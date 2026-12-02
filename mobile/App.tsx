import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Alert, AppState, BackHandler, KeyboardAvoidingView, Linking, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { usePreventScreenCapture } from "expo-screen-capture";
import { randomUUID } from "expo-crypto";
import { backend } from "./backend";
import { clearAbandonedAudio, useNativeDictation } from "./useNativeDictation";

type Backend = NonNullable<typeof backend>;
type Profile = { id: string; display_name: string; role: "admin" | "clinician" };
type Patient = { id: string; name: string; internal_code: string };
type Episode = { id: string; title: string };
const sections = {
  subjective: "Subjetiva",
  objective: "Objetiva",
  clinical_analysis: "Análise clínica",
  intervention: "Intervenção",
  response: "Resposta",
  plan: "Plano",
} as const;
type Section = keyof typeof sections;
const sectionKeys = Object.keys(sections) as Section[];
type Notes = Partial<Record<Section, string>>;
const types = { avaliacao: "Avaliação", tratamento: "Tratamento", reavaliacao: "Reavaliação", alta: "Alta" } as const;

export default function App() {
  usePreventScreenCapture();
  useEffect(() => { clearAbandonedAudio(); }, []);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe}>
        {backend ? <Clinic api={backend} /> : <Text style={styles.error}>Falta configurar a ligação da app ao servidor e ao Supabase.</Text>}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Clinic({ api }: { api: Backend }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    const { data: { subscription } } = api.supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") setProfile(null);
    });
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") void api.supabase.auth.startAutoRefresh();
      else void api.supabase.auth.stopAutoRefresh();
    });
    return () => {
      appState.remove();
      subscription.unsubscribe();
      void api.supabase.auth.stopAutoRefresh();
    };
  }, [api]);

  return profile
    ? <Workspace api={api} profile={profile} onLogout={async () => {
        await api.supabase.auth.signOut({ scope: "local" });
        setProfile(null);
      }} />
    : <Login api={api} onLogin={setProfile} />;
}

function Login({ api, onLogin }: { api: Backend; onLogin: (profile: Profile) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function login() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: loginError } = await api.supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (loginError || !data.user) {
        setError("Não foi possível iniciar sessão. Confirma o email e a palavra-passe.");
        return;
      }
      const { data: profile, error: profileError } = await api.supabase.from("profile")
        .select("id, display_name, role").eq("id", data.user.id).maybeSingle();
      if (profileError || !profile || !["admin", "clinician"].includes(profile.role)) {
        await api.supabase.auth.signOut({ scope: "local" });
        setError("Não foi possível confirmar o perfil clínico. Contacta o administrador se o problema persistir.");
        return;
      }
      setPassword("");
      onLogin(profile as Profile);
    } catch {
      setError("Não foi possível ligar. Verifica a ligação à internet.");
    } finally {
      setBusy(false);
    }
  }

  return <Screen>
    <Text style={styles.title}>Espaço N Saúde</Text>
    <Text style={styles.subtitle}>Ditado de notas clínicas</Text>
    <Text>Email</Text>
    <TextInput accessibilityLabel="Email" style={styles.input} autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={email} onChangeText={setEmail} />
    <Text>Palavra-passe</Text>
    <TextInput accessibilityLabel="Palavra-passe" style={styles.input} secureTextEntry autoComplete="current-password" value={password} onChangeText={setPassword} />
    <Button label={busy ? "A entrar…" : "Iniciar sessão"} disabled={busy || !email.trim() || !password} onPress={login} />
    {error ? <ErrorText>{error}</ErrorText> : null}
  </Screen>;
}

function Workspace({ api, profile, onLogout }: { api: Backend; profile: Profile; onLogout: () => Promise<void> }) {
  const [patient, setPatient] = useState<Patient | null>(null);
  const [episode, setEpisode] = useState<Episode | null>(null);
  return episode && patient
    ? <SessionEditor api={api} episode={episode} patient={patient} profile={profile} onBack={() => setEpisode(null)} />
    : patient
      ? <RecordList key={patient.id} title={patient.name} api={api} patient={patient} onBack={() => setPatient(null)} onEpisode={setEpisode} />
      : <RecordList title={profile.role === "admin" ? "Utentes" : "Os meus utentes"} api={api} onPatient={setPatient} onLogout={onLogout} />;
}

type ListProps = { api: Backend; title: string } & (
  { patient: Patient; onBack: () => void; onEpisode: (episode: Episode) => void }
  | { patient?: undefined; onPatient: (patient: Patient) => void; onLogout: () => Promise<void> }
);

function RecordList(props: ListProps) {
  const [query, setQuery] = useState("");
  const [records, setRecords] = useState<(Patient | Episode)[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const { api, patient } = props;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const term = query.trim().replace(/[(),.%_*\\]/g, "").slice(0, 80);
        let patients = api.supabase.from("patient").select("id, name, internal_code").order("name").limit(50);
        if (term) patients = patients.or(`name.ilike.%${term}%,internal_code.ilike.%${term}%`);
        const result = patient
          ? await api.supabase.from("episode_of_care").select("id, title")
            .eq("patient_id", patient.id).eq("status", "ativo").is("archived_at", null)
            .order("start_date", { ascending: false }).limit(50).abortSignal(controller.signal)
          : await patients.abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (result.error) {
          setRecords([]);
          setError("Não foi possível carregar a lista.");
        } else {
          setRecords(result.data ?? []);
          setError("");
        }
      } catch {
        if (!controller.signal.aborted) setError("Não foi possível ligar. Verifica a ligação à internet.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    const timer = setTimeout(load, patient ? 0 : 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, patient, query, reload]);

  return <Screen>
    <View style={styles.row}>
      {props.patient ? <Button label="Voltar" onPress={props.onBack} /> : <Button label="Terminar sessão" onPress={props.onLogout} />}
    </View>
    <Text style={styles.title}>{props.title}</Text>
    <Text style={styles.subtitle}>{props.patient ? "Episódios ativos" : "Escolhe o utente para ditar uma nota."}</Text>
    {!props.patient && <TextInput accessibilityLabel="Pesquisar utentes" placeholder="Pesquisar por nome ou código" style={styles.input} value={query} onChangeText={(text) => { setLoading(true); setQuery(text); }} />}
    {loading && <ActivityIndicator accessibilityLabel="A carregar" />}
    {!loading && !error && !records.length && <Text>{props.patient ? "Sem episódios ativos." : "Não foram encontrados utentes."}</Text>}
    {error ? <><ErrorText>{error}</ErrorText><Button label="Tentar novamente" onPress={() => { setLoading(true); setReload(reload + 1); }} /></> : null}
    {!loading && !error && records.map((record) => "name" in record
      ? <Button key={record.id} label={`${record.name} · ${record.internal_code}`} onPress={() => { if (!props.patient) props.onPatient(record); }} />
      : <Button key={record.id} label={record.title} onPress={() => { if (props.patient) props.onEpisode(record); }} />)}
    {!props.patient && !loading && records.length === 50 && <Text style={styles.subtitle}>A mostrar 50 resultados. Pesquisa pelo nome ou código para encontrar outro utente.</Text>}
  </Screen>;
}

function SessionEditor({ api, episode, patient, profile, onBack }: {
  api: Backend; episode: Episode; patient: Patient; profile: Profile; onBack: () => void;
}) {
  const [section, setSection] = useState<Section>("subjective");
  const [type, setType] = useState<keyof typeof types>("tratamento");
  const [notes, setNotes] = useState<Notes>({});
  const [transcripts, setTranscripts] = useState<Notes>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [id] = useState(randomUUID);
  const savingRef = useRef(false);
  const voice = useNativeDictation<Section>((key, text) => {
    const add = (previous: Notes) => ({ ...previous, [key]: previous[key] ? `${previous[key]}\n${text}` : text });
    setNotes(add);
    setTranscripts(add);
  });
  const busy = voice.phase !== "idle" || saving;
  const hasText = sectionKeys.some((key) => notes[key]?.trim());
  const dirty = sectionKeys.some((key) => notes[key]?.trim() || transcripts[key]?.trim());

  function back() {
    if (busy) return;
    if (!dirty) return onBack();
    Alert.alert("Sair sem guardar?", "As alterações desta sessão serão perdidas.", [
      { text: "Continuar a editar", style: "cancel" }, { text: "Sair sem guardar", style: "destructive", onPress: onBack },
    ]);
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { back(); return true; });
    return () => subscription.remove();
  });

  async function save() {
    if (busy || savingRef.current || !hasText) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    const now = new Date();
    const localDate = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
    const fields = Object.fromEntries(sectionKeys.flatMap((key) => [
      [key, notes[key] ?? ""], [`${key}_transcript`, transcripts[key] ?? ""],
    ]));
    try {
      const { error: saveError } = await api.supabase.from("session").upsert({
        id, ...fields, episode_id: episode.id, date: localDate, type,
        clinician: profile.display_name, clinician_id: profile.id,
      }, { onConflict: "id" }).select("id").single();
      if (saveError) throw saveError;
      Alert.alert("Sessão guardada");
      onBack();
    } catch {
      setError("Não foi possível guardar a sessão. O texto continua aqui. Confirma a ligação e tenta novamente.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <Screen>
    <View style={styles.row}><Button label="Voltar" disabled={busy} onPress={back} /></View>
    <Text style={styles.title}>Nova sessão</Text>
    <Text style={styles.subtitle}>{patient.name} · {episode.title}</Text>
    <Text style={styles.label}>Tipo de sessão</Text>
    <View style={styles.row}>{(Object.keys(types) as (keyof typeof types)[]).map((key) =>
      <Button key={key} label={types[key]} selected={type === key} disabled={busy} onPress={() => setType(key)} />)}</View>
    <Text style={styles.label}>Secção</Text>
    <View style={styles.row}>{sectionKeys.map((key) =>
      <Button key={key} label={sections[key]} selected={section === key} disabled={busy} onPress={() => { voice.discard(); setSection(key); }} />)}</View>
    <Text style={styles.label}>{sections[section]}</Text>
    <Text style={styles.subtitle}>Dita a nota do profissional e evita nomes ou outros dados identificativos no áudio. O áudio é enviado para transcrição.</Text>
    <View style={styles.row}>
      {voice.phase === "idle" && <Button label="Gravar ditado" disabled={saving} onPress={() => voice.start(section)} />}
      {voice.phase === "permission" && <Text accessibilityLiveRegion="polite">A aguardar autorização…</Text>}
      {voice.phase === "recording" && <>
        <Button label="Parar e transcrever" onPress={voice.stop} />
        <Text style={styles.subtitle}>{voice.seconds} s / 90 s</Text>
      </>}
      {voice.phase === "transcribing" && <Text accessibilityLiveRegion="polite">A transcrever…</Text>}
      {voice.phase === "retry" && <>
        <Button label="Repetir envio" onPress={voice.send} />
        <Button label="Descartar gravação" onPress={voice.discard} />
      </>}
    </View>
    {voice.error ? <ErrorText>{voice.error}</ErrorText> : null}
    {voice.settingsRequired && <Button label="Abrir definições" onPress={() => Linking.openSettings().catch(() => {})} />}
    <TextInput accessibilityLabel={`Editar ${sections[section]}`} style={[styles.input, styles.note]}
      value={notes[section] ?? ""} placeholder="Escreve aqui ou dita a nota."
      editable={!saving} multiline textAlignVertical="top"
      onChangeText={(text) => setNotes((previous) => ({ ...previous, [section]: text }))} />
    <Text style={styles.subtitle}>Revê o texto antes de guardar. Os rascunhos só ficam nesta sessão da app.</Text>
    <Button label={saving ? "A guardar…" : "Concluir sessão"} disabled={busy || !hasText} onPress={save} selected />
    {error ? <ErrorText>{error}</ErrorText> : null}
  </Screen>;
}

function Screen({ children }: { children: React.ReactNode }) {
  return (
    <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">{children}</ScrollView>
    </KeyboardAvoidingView>
  );
}

function Button({ label, onPress, disabled = false, selected }: {
  label: string; onPress: () => void | Promise<void>; disabled?: boolean; selected?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled, selected }} disabled={disabled}
    onPress={onPress} style={[styles.button, selected && styles.selected, disabled && styles.disabled]}>
    <Text style={[styles.buttonText, selected && styles.selectedText]}>{label}</Text>
  </Pressable>;
}

function ErrorText({ children }: { children: string }) {
  return <Text accessibilityRole="alert" style={styles.error}>{children}</Text>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f8fafc" },
  content: { padding: 18, paddingBottom: 36, gap: 12, width: "100%", maxWidth: 640, alignSelf: "center" },
  title: { color: "#0f172a", fontSize: 26, fontWeight: "700" },
  subtitle: { color: "#475569", lineHeight: 20 },
  label: { color: "#0f172a", fontWeight: "600", fontSize: 16 },
  input: { borderWidth: 1, borderColor: "#94a3b8", borderRadius: 10, padding: 12, minHeight: 48, backgroundColor: "#fff", color: "#0f172a" },
  note: { minHeight: 150 },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  button: { minHeight: 48, paddingVertical: 11, paddingHorizontal: 13, borderRadius: 10, backgroundColor: "#e0eaf8", justifyContent: "center" },
  buttonText: { color: "#172554", fontWeight: "600" },
  selected: { backgroundColor: "#1d4ed8" },
  selectedText: { color: "#fff" },
  disabled: { opacity: 0.55 },
  error: { color: "#991b1b", paddingVertical: 6 },
});
