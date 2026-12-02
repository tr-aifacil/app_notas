"use client";

import { useEffect, useRef, useState } from "react";

type Phase = "idle" | "permission" | "recording" | "transcribing" | "retry";
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SECONDS = 90;

function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export function useVoiceCapture({
  section, acquire, release, append
}: {
  section: string;
  acquire: (section: string) => boolean;
  release: (section: string) => void;
  append: (text: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const active = useRef(false);
  const mounted = useRef(false);
  const attempt = useRef(0);
  const recorder = useRef<MediaRecorder | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const file = useRef<File | undefined>(undefined);
  const request = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    const cleanup = () => {
      active.current = false;
      attempt.current++;
      window.clearInterval(timer.current);
      request.current?.abort();
      request.current = undefined;
      file.current = undefined;
      const current = recorder.current;
      recorder.current = undefined;
      if (current) {
        current.onstop = null;
        current.ondataavailable = null;
        current.onerror = null;
        if (current.state !== "inactive") current.stop();
        stopTracks(current.stream);
      }
      release(section);
    };
    const leavePage = () => {
      cleanup();
      setPhase("idle");
    };
    window.addEventListener("pagehide", leavePage);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", leavePage);
      cleanup();
    };
  }, [release, section]);

  function finish() {
    active.current = false;
    file.current = undefined;
    setPhase("idle");
    release(section);
  }

  async function send() {
    if (!active.current || !file.current || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setPhase("transcribing");
    const timeout = window.setTimeout(() => controller.abort(), 65000);
    try {
      const body = new FormData();
      body.append("audio", file.current);
      const response = await fetch("/api/audio/transcribe", { method: "POST", body, signal: controller.signal });
      const json = await response.json().catch(() => null);
      if (!mounted.current || !active.current || request.current !== controller) return;
      if (response.status === 413 || response.status === 415) {
        setError("O formato ou tamanho da gravação não é suportado. Grava um segmento mais curto.");
        finish();
        return;
      }
      if (!response.ok) {
        setError(json?.error || "Não foi possível transcrever. Podes repetir o envio.");
        setPhase("retry");
        return;
      }
      const text = typeof json?.transcript === "string" ? json.transcript.trim() : "";
      if (text) append(text);
      else setError("Não foi detetada fala. Podes ditar novamente.");
      finish();
    } catch {
      if (mounted.current && active.current && request.current === controller) {
        setError("A transcrição não chegou. Podes repetir o envio sem voltar a ditar.");
        setPhase("retry");
      }
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) request.current = undefined;
    }
  }

  function stop() {
    const current = recorder.current;
    window.clearInterval(timer.current);
    if (current && current.state !== "inactive") {
      setPhase("transcribing");
      current.stop();
      stopTracks(current.stream);
    }
  }

  async function start() {
    if (active.current || !acquire(section)) return;
    active.current = true;
    const currentAttempt = ++attempt.current;
    setError("");
    setSeconds(0);
    setPhase("permission");
    let stream: MediaStream | undefined;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        setError("Este navegador não permite gravar aqui. Podes escrever a nota normalmente.");
        finish();
        return;
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current || !active.current || currentAttempt !== attempt.current) {
        stopTracks(stream);
        return;
      }
      const mimeType = ["audio/webm", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
      const current = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64000 });
      recorder.current = current;
      const chunks: Blob[] = [];
      let bytes = 0;
      let failed = false;
      current.ondataavailable = ({ data }) => {
        if (!data.size || failed) return;
        bytes += data.size;
        if (bytes <= MAX_BYTES) chunks.push(data);
        if (bytes >= MAX_BYTES - 128 * 1024) stop();
      };
      current.onerror = () => {
        failed = true;
        setError("A gravação foi interrompida. Tenta novamente.");
        stop();
      };
      current.onstop = () => {
        window.clearInterval(timer.current);
        stopTracks(current.stream);
        recorder.current = undefined;
        if (!mounted.current || !active.current) return;
        if (failed || bytes === 0 || bytes > MAX_BYTES) {
          if (!failed) setError(bytes ? "A gravação ultrapassou o limite. Grava um segmento mais curto." : "A gravação está vazia. Tenta novamente.");
          finish();
          return;
        }
        const type = (current.mimeType || chunks[0]?.type || "").split(";")[0];
        if (type !== "audio/mp4" && type !== "audio/webm") {
          setError("Este navegador gravou num formato não suportado. Podes escrever a nota normalmente.");
          finish();
          return;
        }
        file.current = new File(chunks, `gravacao.${type === "audio/mp4" ? "mp4" : "webm"}`, { type });
        void send();
      };
      current.start(500);
      const started = Date.now();
      timer.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - started) / 1000);
        setSeconds(Math.min(elapsed, MAX_SECONDS));
        if (elapsed >= MAX_SECONDS) stop();
      }, 250);
      setPhase("recording");
    } catch (reason) {
      stopTracks(stream);
      if (!mounted.current || !active.current || currentAttempt !== attempt.current) return;
      recorder.current = undefined;
      setError(reason instanceof DOMException && reason.name === "NotAllowedError"
        ? "O microfone está bloqueado. Permite o acesso nas definições do navegador ou escreve a nota."
        : "Não foi possível iniciar a gravação. Confirma se o microfone está disponível.");
      finish();
    }
  }

  return { phase, seconds, error, start, stop, retry: send, discard: () => { setError(""); finish(); } };
}
