import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import {
  RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync,
  useAudioRecorder, useAudioRecorderState,
} from "expo-audio";
import { randomUUID } from "expo-crypto";
import { fetch } from "expo/fetch";
import { Directory, File, Paths } from "expo-file-system";
import { backend } from "./backend";

const maxSeconds = 90;
const maxBytes = 4 * 1024 * 1024;
type Phase = "idle" | "permission" | "recording" | "transcribing" | "retry";
const audioDirectory = Platform.OS === "android" ? "Audio" : "ExpoAudio";
const recordingOptions = {
  ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, directory: "cache" as const,
};

function removeFile(file: File | null) {
  try {
    if (file?.exists) file.delete();
  } catch {
    // The OS may have cleared the temporary file already; also sweep on launch.
  }
}

export function clearAbandonedAudio() {
  try {
    const cache = new Directory(Paths.cache, audioDirectory);
    if (!cache.exists) return;
    for (const file of cache.list()) {
      if (file instanceof File && /^notas-[a-f0-9-]+\.m4a$/i.test(file.name)) removeFile(file);
    }
  } catch {
    // The cache is private to the app and can be removed by the system.
  }
}

export function useNativeDictation<S extends string>(append: (section: S, text: string) => void) {
  const phaseRef = useRef<Phase>("idle");
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [settingsRequired, setSettingsRequired] = useState(false);
  const sectionRef = useRef<S | null>(null);
  const file = useRef<File | null>(null);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);

  const nativeFinish = useRef<(url: string | null, failed: boolean) => void>(() => {});
  const recorder = useAudioRecorder(recordingOptions, ({ isFinished, hasError, mediaServicesDidReset, url }) => {
    if (isFinished || hasError || mediaServicesDidReset) {
      nativeFinish.current(url, hasError || !!mediaServicesDidReset);
    }
  });
  const status = useAudioRecorderState(recorder, 250);

  function move(next: Phase) {
    phaseRef.current = next;
    setPhase(next);
  }

  function discard() {
    generation.current++;
    request.current?.abort();
    request.current = null;
    removeFile(file.current);
    file.current = null;
    sectionRef.current = null;
    move("idle");
  }

  async function send() {
    if (!backend || !file.current || !sectionRef.current || request.current) return;
    const run = generation.current;
    const controller = new AbortController();
    request.current = controller;
    const section = sectionRef.current;
    setError("");
    move("transcribing");
    const timeout = setTimeout(() => controller.abort(), 65000);
    try {
      const currentFile = file.current;
      if (!currentFile.exists || currentFile.size <= 0 || currentFile.size > maxBytes) {
        setError("O ficheiro está vazio ou ultrapassou o limite. Grava um segmento mais curto.");
        discard();
        return;
      }
      const { data: { session } } = await backend.supabase.auth.getSession();
      if (generation.current !== run) return;
      if (!session) throw new Error("A sessão expirou. Entra novamente.");
      const body = new FormData();
      body.append("audio", currentFile.slice(0, currentFile.size, "audio/mp4"), "gravacao.m4a");
      const res = await fetch(`${backend.appOrigin}/api/audio/transcribe`, {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
        redirect: "error",
        body,
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (generation.current !== run) return;
      if (!res.ok) {
        setError(typeof json?.error === "string" ? json.error : "Não foi possível transcrever. Podes repetir o envio.");
        if ([401, 403, 413, 415].includes(res.status)) discard();
        else move("retry");
        return;
      }
      const text = typeof json?.transcript === "string" ? json.transcript.trim() : "";
      if (text) append(section, text);
      else setError("Não foi detetada fala. Podes ditar novamente.");
      discard();
    } catch {
      if (generation.current !== run) return;
      setError("Não foi possível concluir a transcrição. Podes repetir o envio.");
      move("retry");
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
    }
  }

  async function start(section: S) {
    if (phaseRef.current !== "idle") return;
    const run = ++generation.current;
    setError("");
    setSettingsRequired(false);
    move("permission");
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (generation.current !== run) return;
      if (!permission.granted) {
        setSettingsRequired(!permission.canAskAgain);
        setError("Ativa o microfone nas definições do telemóvel ou escreve a nota.");
        discard();
        return;
      }
      if (AppState.currentState !== "active") {
        discard();
        return;
      }
      const fileName = `notas-${randomUUID()}`;
      const expected = new File(Paths.cache, audioDirectory, `${fileName}.m4a`);
      file.current = expected;
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true, allowsBackgroundRecording: false });
      if (generation.current !== run) return;
      await recorder.prepareToRecordAsync({ ...recordingOptions, fileName });
      if (generation.current !== run || AppState.currentState !== "active") {
        await recorder.stop().catch(() => {});
        removeFile(expected);
        if (generation.current === run) discard();
        return;
      }
      sectionRef.current = section;
      move("recording");
      recorder.record({ forDuration: maxSeconds });
    } catch {
      if (generation.current !== run) return;
      await recorder.stop().catch(() => {});
      setError("Não foi possível iniciar o microfone. Tenta novamente.");
      discard();
    }
  }

  async function stop() {
    if (phaseRef.current !== "recording") return;
    const run = generation.current;
    move("transcribing");
    try {
      await recorder.stop();
      if (generation.current !== run) return;
      if (recorder.uri) file.current = new File(recorder.uri);
      await send();
    } catch {
      if (generation.current !== run) return;
      setError("A gravação foi interrompida. Tenta novamente.");
      discard();
    }
  }

  useEffect(() => {
    nativeFinish.current = (url, failed) => {
      if (phaseRef.current !== "recording") return;
      if (failed) {
        setError("A gravação foi interrompida. Tenta novamente.");
        discard();
        return;
      }
      if (url) file.current = new File(url);
      void send();
    };
  });

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" || phaseRef.current !== "recording") return;
      move("transcribing");
      void recorder.stop().catch(() => {}).finally(() => {
        setError("A gravação foi interrompida ao sair da app.");
        discard();
      });
    });
    return () => {
      subscription.remove();
      generation.current++;
      phaseRef.current = "idle";
      request.current?.abort();
      removeFile(file.current);
    };
  }, [recorder]);

  return { phase, seconds: Math.min(maxSeconds, Math.floor(status.durationMillis / 1000)), start, stop, send, discard, error, settingsRequired };
}
