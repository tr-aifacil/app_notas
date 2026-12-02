"use client";

import { useState } from "react";
import { useVoiceCapture } from "@/lib/ai/useVoiceCapture";
import { useToast } from "@/components/ToastProvider";

type Props = {
  section: "subjective" | "objective" | "clinical_analysis" | "intervention" | "response" | "plan";
  title: string;
  description?: string;
  transcript: string;
  finalText: string;
  onAppendTranscript: (v: string) => void;
  acquireVoice: (section: string) => boolean;
  releaseVoice: (section: string) => void;
  voiceLocked: boolean;
  onChangeFinalText: (v: string) => void;
  onSave?: (transcript: string, finalText: string) => Promise<void>;
};

export default function SectionCard(props: Props) {
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const { phase, seconds, error, start, stop, retry, discard } = useVoiceCapture({
    section: props.section,
    acquire: props.acquireVoice,
    release: props.releaseVoice,
    append: (text) => {
      props.onAppendTranscript(text);
      setSaved(false);
    },
  });
  const busy = phase !== "idle";

  return (
    <section id={`section-${props.section}-card`} className="card scroll-mt-4 space-y-3">
      <h3 className="text-lg font-semibold">{props.title}</h3>
      {props.description && <p className="text-sm text-brand-muted">{props.description}</p>}
      <p className="text-xs text-brand-muted">A gravação é enviada à OpenAI para transcrição; o áudio não fica guardado na app.</p>
      <div className="flex flex-wrap items-center gap-2">
        {phase === "idle" && <button className="btn-brand-secondary" onClick={start} type="button" disabled={props.voiceLocked || saving}>Gravar</button>}
        {phase === "recording" && <>
          <button className="btn-brand-secondary" onClick={stop} type="button">Parar e transcrever</button>
          <span>{seconds} s / 90 s</span>
        </>}
        {phase === "permission" && <span role="status">A aguardar autorização do microfone…</span>}
        {phase === "transcribing" && <span role="status">A transcrever…</span>}
        {phase === "retry" && <>
          <button className="btn-brand-secondary" onClick={retry} type="button">Repetir envio</button>
          <button className="btn-brand-secondary" onClick={discard} type="button">Descartar gravação</button>
        </>}
      </div>
      {error && <p className="text-sm text-state-error" role="alert">{error}</p>}

      <div>
        <label className="label" htmlFor={`section-${props.section}`}>{props.title}</label>
        <textarea
          id={`section-${props.section}`}
          className="input min-h-40"
          value={props.finalText}
          onChange={(e) => {
            props.onChangeFinalText(e.target.value);
            setSaved(false);
            setSaveError(null);
          }}
        />
      </div>

      {props.onSave && (
        <div className="flex items-center gap-3 pt-1">
          <button
            className="btn-brand-secondary"
            type="button"
            disabled={saving || busy}
            onClick={async () => {
              setSaving(true);
              setSaved(false);
              setSaveError(null);
              try {
                await props.onSave!(props.transcript, props.finalText);
                setSaved(true);
                success("Guardado com sucesso");
              } catch (err) {
                const msg = err instanceof Error ? err.message : "Erro ao guardar secção.";
                setSaveError(msg);
                toastError("Erro ao guardar");
              } finally {
                setSaving(false);
              }
            }}
          >
            {saving ? "A guardar..." : `Guardar ${props.title}`}
          </button>
          {saved && <span className="text-sm text-state-success">✓ Guardado</span>}
          {saveError && <span className="text-sm text-state-error">{saveError}</span>}
        </div>
      )}
    </section>
  );
}
