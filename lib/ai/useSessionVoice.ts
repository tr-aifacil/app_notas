"use client";

import { useCallback, useRef, useState } from "react";

export function useSessionVoice() {
  const owner = useRef<string | null>(null);
  const [activeSection, setActiveSection] = useState<string | null>(null);

  const acquire = useCallback((section: string) => {
    if (owner.current) return false;
    owner.current = section;
    setActiveSection(section);
    return true;
  }, []);

  const release = useCallback((section: string) => {
    if (owner.current !== section) return;
    owner.current = null;
    setActiveSection(null);
  }, []);

  return { owner, activeSection, acquire, release };
}

export function appendDictation(note: string, transcript: string) {
  return note ? `${note}\n${transcript}` : transcript;
}
