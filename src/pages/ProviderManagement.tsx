import { useEffect, useState } from "react";
import { Icon } from "../icons";
import { manageEngineCredential, manageEngineProvider, redact } from "../engine/adapter";
import type {
  CredentialRequest,
  ManagementResult,
  ProviderFields,
  ProviderRequest,
  ProviderRole,
} from "../engine/types";
import { useApp } from "../state/AppState";

const roles: ProviderRole[] = ["brain", "decide", "motor", "verify", "speech"];

interface ProviderView {
  kind?: string;
  protocol?: string | null;
  endpoint?: string | null;
  model?: string | null;
  api_key_env?: string | null;
  credential_name?: string | null;
  thinking?: boolean | null;
}
interface ProviderData {
  providers?: Record<string, ProviderView>;
  routing?: Record<string, string | { provider: string; model: string }>;
}
interface CredentialData { credentials?: string[]; }

function WorkspaceUnavailable() {
  const { t } = useApp();
  return <div className="management-unavailable"><Icon name="lock" size={18}/><strong>{t("Engine unavailable", "موتور در دسترس نیست")}</strong><p>{t("Connect the pinned DeskDive Engine to manage its configuration.", "برای مدیریت تنظیمات، موتور DeskDive را متصل کنید.")}</p></div>;
}

export function ProviderManagement() {
  const { t, prefs, bridge, connected, pushToast, askConfirm } = useApp();
  const [providers, setProviders] = useState<Record<string, ProviderView>>({});
  const [routing, setRouting] = useState<Record<string, string | { provider: string; model: string }>>({});
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("openai-compat");
  const [protocol, setProtocol] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [credentialName, setCredentialName] = useState("");
  const [apiKeyEnv, setApiKeyEnv] = useState("");
  const [thinking, setThinking] = useState(false);
  const [routeRole, setRouteRole] = useState<ProviderRole>("brain");

  const apply = (data: unknown) => {
    const value = (data && typeof data === "object" ? data : {}) as ProviderData;
    setProviders(value.providers && typeof value.providers === "object" ? value.providers : {});
    setRouting(value.routing && typeof value.routing === "object" ? value.routing : {});
  };
  const load = async (quiet = false) => {
    if (!bridge || !connected) return;
    setLoading(true);
    try {
      const result = await manageEngineProvider({ action: "list" }, prefs.enginePath);
      if (!result.data || typeof result.data !== "object" || !("providers" in result.data)) {
        throw new Error("Engine provider response did not contain the documented registry fields.");
      }
      apply(result.data);
      setLoaded(true);
      setError("");
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 700);
      if (!quiet) setError(message);
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [bridge, connected, prefs.enginePath]);

  const reset = () => {
    setEditing("");
    setName("");
    setKind("openai-compat");
    setProtocol("");
    setEndpoint("");
    setModel("");
    setCredentialName("");
    setApiKeyEnv("");
    setThinking(false);
  };
  const save = async () => {
    if (loading) return;
    const providerName = name.trim();
    const fields: ProviderFields = {
      kind: kind.trim(),
      protocol: protocol.trim() || null,
      endpoint: endpoint.trim(),
      model: model.trim(),
      credentialName: credentialName.trim() || null,
      apiKeyEnv: apiKeyEnv.trim() || null,
      thinking,
    };
    const request: ProviderRequest = editing
      ? { action: "edit", name: editing, rename: providerName !== editing ? providerName : null, fields }
      : { action: "add", name: providerName, fields };
    setLoading(true);
    try {
      const result = await manageEngineProvider(request, prefs.enginePath);
      apply(result.data);
      reset();
      pushToast("success", t("Provider saved", "ارائه‌دهنده ذخیره شد"), t("The Engine configuration was updated.", "پیکربندی موتور به‌روزرسانی شد."));
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 700);
      setError(message);
      pushToast("error", t("Provider update failed", "ذخیره ارائه‌دهنده ناموفق بود"), message);
    } finally { setLoading(false); }
  };
  const edit = (providerName: string) => {
    const item = providers[providerName];
    if (!item) return;
    setEditing(providerName);
    setName(providerName);
    setKind(item.kind || "openai-compat");
    setProtocol(item.protocol || "");
    setEndpoint(item.endpoint || "");
    setModel(item.model || "");
    setCredentialName(item.credential_name || "");
    setApiKeyEnv(item.api_key_env || "");
    setThinking(Boolean(item.thinking));
  };
  const perform = async (request: ProviderRequest) => {
    setLoading(true);
    try {
      const result = await manageEngineProvider(request, prefs.enginePath);
      if (result.data) apply(result.data);
      if (request.action === "test") {
        const summary = result.data ? redact(JSON.stringify(result.data)).slice(0, 480) : t("The Engine returned a successful provider test.", "موتور آزمون ارائه‌دهنده را موفق گزارش کرد.");
        pushToast("success", t("Provider test finished", "آزمون ارائه‌دهنده انجام شد"), summary);
      } else {
        await load(true);
        pushToast("success", t("Provider configuration updated", "پیکربندی ارائه‌دهنده به‌روزرسانی شد"));
      }
      setError("");
    } catch (reason) {
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 700);
      setError(message);
      pushToast("error", t("Provider action failed", "عملیات ارائه‌دهنده ناموفق بود"), message);
    } finally { setLoading(false); }
  };
  const remove = (providerName: string) => askConfirm({
    title: t("Remove provider?", "ارائه‌دهنده حذف شود؟"),
    body: t("This removes the provider from the Engine configuration. Role routes may need reassignment.", "این کار ارائه‌دهنده را از تنظیمات موتور حذف می‌کند. مسیر نقش‌ها ممکن است نیاز به تنظیم مجدد داشته باشد."),
    confirmLabel: t("Remove", "حذف"),
    cancelLabel: t("Cancel", "انصراف"),
    onConfirm: () => void perform({ action: "remove", name: providerName }),
  });
  const routeProvider = async (providerName: string) => {
    await perform({ action: "route", role: routeRole, provider: providerName });
  };
  const routeName = (role: ProviderRole) => {
    const value = routing[role];
    if (typeof value === "string") return value;
    return value?.provider || (value as unknown as { with_model?: { provider?: string } })?.with_model?.provider || "—";
  };

  if (!bridge || !connected) return <WorkspaceUnavailable />;
  return (
    <div className="management-stack">
      <div className="management-heading">
        <div><strong>{t("Provider registry", "فهرست ارائه‌دهندگان")}</strong><p>{t("Manage the Engine's named providers and five model roles.", "ارائه‌دهندگان نام‌دار موتور و پنج نقش مدل را مدیریت کنید.")}</p></div>
        <button className="btn btn-small" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={14}/>{t("Refresh", "تازه‌سازی")}</button>
      </div>
      {error && <p className="note note-error" dir="auto">{error}</p>}
      <div className="provider-route-grid">
        {roles.map((role) => (
          <div className="provider-route" key={role}>
            <span>{role.toUpperCase()}</span>
            <strong dir="auto">{routeName(role)}</strong>
          </div>
        ))}
      </div>
      <section className="management-form">
        <div className="management-form-title">
          <strong>{editing ? t("Edit provider", "ویرایش ارائه‌دهنده") : t("Add provider", "افزودن ارائه‌دهنده")}</strong>
          {editing && <button className="btn btn-ghost btn-small" onClick={reset}>{t("Cancel edit", "لغو ویرایش")}</button>}
        </div>
        <fieldset className="management-fields" disabled={loading}>
          <label>{t("Provider name", "نام ارائه‌دهنده")}<input value={name} onChange={(e) => setName(e.target.value)} placeholder="local_model" dir="ltr"/></label>
          <label>{t("Provider kind", "نوع ارائه‌دهنده")}<input value={kind} onChange={(e) => setKind(e.target.value)} placeholder="openai-compat" dir="ltr"/></label>
          <label className="management-field-wide">{t("Endpoint", "نشانی Endpoint")}<input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="http://127.0.0.1:8000/v1" dir="ltr"/></label>
          <label>{t("Model", "مدل")}<input value={model} onChange={(e) => setModel(e.target.value)} placeholder="model-name" dir="ltr"/></label>
          <label>{t("Protocol (optional)", "پروتکل (اختیاری)")}<input value={protocol} onChange={(e) => setProtocol(e.target.value)} placeholder="chat_completions" dir="ltr"/></label>
          <label>{t("Credential name", "نام Credential")}<input value={credentialName} onChange={(e) => setCredentialName(e.target.value)} placeholder="provider_key" dir="ltr"/></label>
          <label>{t("API key environment variable", "متغیر محیطی کلید API")}<input value={apiKeyEnv} onChange={(e) => setApiKeyEnv(e.target.value)} placeholder="OPENAI_API_KEY" dir="ltr"/></label>
        </fieldset>
        <label className="management-checkbox"><input type="checkbox" checked={thinking} onChange={(e) => setThinking(e.target.checked)}/>{t("Enable thinking (when supported)", "فعال‌کردن Thinking (در صورت پشتیبانی)")}</label>
        <div className="management-actions">
          <button className="btn btn-primary" onClick={() => void save()} disabled={loading || !name.trim() || !kind.trim() || !endpoint.trim() || !model.trim()}>
            {loading ? t("Saving…", "در حال ذخیره…") : editing ? t("Save changes", "ذخیره تغییرات") : t("Add provider", "افزودن ارائه‌دهنده")}
          </button>
        </div>
      </section>
      <div className="management-heading"><strong>{t("Configured providers", "ارائه‌دهندگان تنظیم‌شده")}</strong><span>{Object.keys(providers).length}</span></div>
      {!loaded
        ? <p className="management-empty">{loading ? t("Loading providers from the Engine…", "در حال دریافت ارائه‌دهندگان از موتور…") : t("Provider list has not loaded yet.", "فهرست ارائه‌دهندگان هنوز دریافت نشده است.")}</p>
        : Object.keys(providers).length === 0
        ? <p className="management-empty">{t("No providers configured in DeskDive Engine.", "در موتور DeskDive ارائه‌دهنده‌ای تنظیم نشده است.")}</p>
        : Object.entries(providers).map(([providerName, item]) => (
          <article className="provider-card" key={providerName}>
            <div className="provider-card-main">
              <strong>{providerName}</strong>
              <span className="mono" dir="ltr">{(item.kind || "—") + " · " + (item.model || "—")}</span>
              <small dir="ltr">{item.endpoint ? redact(item.endpoint) : "—"}</small>
              {item.credential_name && <small>{t("Credential: ", "اعتبارنامه: ")}{item.credential_name}</small>}
            </div>
            <div className="provider-card-actions">
              <select value={routeRole} onChange={(e) => setRouteRole(e.target.value as ProviderRole)} aria-label={t("Role to route", "نقش برای مسیریابی")}>
                {roles.map((role) => <option key={role} value={role}>{role}</option>)}
              </select>
              <button className="btn btn-small" disabled={loading} onClick={() => void routeProvider(providerName)}>{t("Route", "مسیریابی")}</button>
              <button className="btn btn-small" disabled={loading} onClick={() => void perform({ action: "test", name: providerName })}>{t("Test", "آزمایش")}</button>
              <button className="btn btn-small" disabled={loading} onClick={() => edit(providerName)}><Icon name="sliders" size={13}/>{t("Edit", "ویرایش")}</button>
              <button className="btn btn-small btn-danger" disabled={loading} onClick={() => remove(providerName)}><Icon name="trash" size={13}/>{t("Remove", "حذف")}</button>
            </div>
          </article>
        ))}
    </div>
  );
}

export function CredentialManagement() {
  const { t, prefs, bridge, connected, askConfirm, pushToast } = useApp();
  const [credentials, setCredentials] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("");
  const [secret, setSecret] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const load = async () => {
    if (!bridge || !connected) return;
    try {
      const result: ManagementResult = await manageEngineCredential({ action: "list" }, prefs.enginePath);
      const data = (result.data || {}) as CredentialData;
      if (!Array.isArray(data.credentials)) throw new Error("Engine credential response did not contain the documented name list.");
      setCredentials(data.credentials.filter((x): x is string => typeof x === "string"));
      setLoaded(true);
      setError("");
    } catch (reason) {
      setError(redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 500));
    }
  };
  useEffect(() => { void load(); }, [bridge, connected, prefs.enginePath]);
  const save = async () => {
    if (loading || !name.trim() || !secret) return;
    if (credentials.includes(name.trim())) {
      askConfirm({
        title: t("Replace existing credential?", "اعتبارنامهٔ موجود جایگزین شود؟"),
        body: t("A credential with this name already exists in the Engine store. Storing will replace its secret value.",
          "اعتبارنامه‌ای با این نام در مخزن موتور وجود دارد؛ ذخیره‌کردن مقدار محرمانهٔ آن را جایگزین می‌کند."),
        confirmLabel: t("Replace credential", "جایگزینی اعتبارنامه"),
        cancelLabel: t("Cancel", "انصراف"),
        onConfirm: () => void saveConfirmed(),
      });
      return;
    }
    await saveConfirmed();
  };
  const saveConfirmed = async () => {
    setLoading(true);
    try {
      const request: CredentialRequest = { action: "set", name: name.trim(), secret };
      await manageEngineCredential(request, prefs.enginePath);
      setSecret("");
      setName("");
      await load();
      pushToast("success", t("Credential stored", "اعتبارنامه ذخیره شد"), t("The secret was sent through stdin; the value was not returned.", "مقدار محرمانه از طریق stdin فرستاده شد و بازگردانده نشد."));
    } catch (reason) {
      setSecret("");
      const message = redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 500);
      setError(message);
      pushToast("error", t("Credential save failed", "ذخیره اعتبارنامه ناموفق بود"), message);
    } finally { setLoading(false); }
  };
  const remove = (credential: string) => askConfirm({
    title: t("Remove credential?", "اعتبارنامه حذف شود؟"),
    body: t("This permanently removes the named secret from the Engine's private credential store.", "این کار راز نام‌گذاری‌شده را برای همیشه از مخزن خصوصی موتور حذف می‌کند."),
    confirmLabel: t("Remove credential", "حذف اعتبارنامه"),
    cancelLabel: t("Cancel", "انصراف"),
    onConfirm: () => void removeConfirmed(credential),
  });
  const removeConfirmed = async (credential: string) => {
    setLoading(true);
    try {
      await manageEngineCredential({ action: "remove", name: credential }, prefs.enginePath);
      await load();
      pushToast("success", t("Credential removed", "اعتبارنامه حذف شد"));
    } catch (reason) {
      setError(redact(reason instanceof Error ? reason.message : String(reason)).slice(0, 500));
    } finally { setLoading(false); }
  };

  if (!bridge || !connected) return <WorkspaceUnavailable />;
  return (
    <div className="management-stack">
      <div className="management-heading">
        <div><strong>{t("Private credentials", "اعتبارنامه‌های خصوصی")}</strong><p>{t("Only names are listed. Secret values are never read back into the UI.", "فقط نام‌ها فهرست می‌شوند. مقدار محرمانه هرگز به رابط بازگردانده نمی‌شود.")}</p></div>
        <button className="btn btn-small" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={14}/>{t("Refresh", "تازه‌سازی")}</button>
      </div>
      {error && <p className="note note-error" dir="auto">{error}</p>}
      <section className="management-form">
        <div className="management-form-title"><strong>{t("Store a credential", "ذخیره اعتبارنامه")}</strong></div>
        <fieldset className="management-fields" disabled={loading}>
          <label>{t("Credential name", "نام اعتبارنامه")}<input value={name} onChange={(e) => setName(e.target.value)} placeholder="provider_key" dir="ltr" autoComplete="off"/></label>
          <label>{t("Secret value", "مقدار محرمانه")}<input type="password" dir="ltr" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" spellCheck={false}/></label>
        </fieldset>
        <p className="management-help">{t("The value is passed to the Engine over stdin, never through process arguments. It is cleared after submission.", "مقدار از طریق stdin به موتور داده می‌شود، نه آرگومان فرایند؛ پس از ارسال از فرم پاک می‌شود.")}</p>
        <button className="btn btn-primary" disabled={loading || !name.trim() || !secret} onClick={() => void save()}>{t("Store securely", "ذخیره امن")}</button>
      </section>
      <div className="management-heading"><strong>{t("Stored names", "نام‌های ذخیره‌شده")}</strong><span>{credentials.length}</span></div>
      {!loaded
        ? <p className="management-empty">{t("Credential list has not loaded yet.", "فهرست اعتبارنامه‌ها هنوز دریافت نشده است.")}</p>
        : credentials.length === 0
        ? <p className="management-empty">{t("No credentials found. The Engine does not return secret values.", "اعتبارنامه‌ای پیدا نشد. موتور مقدار محرمانه را برنمی‌گرداند.")}</p>
        : credentials.map((credential) => (
          <div className="credential-row" key={credential}>
            <span><Icon name="lock" size={15}/><strong>{credential}</strong></span>
            <button className="btn btn-small btn-danger" disabled={loading} onClick={() => remove(credential)}><Icon name="trash" size={13}/>{t("Remove", "حذف")}</button>
          </div>
        ))}
    </div>
  );
}
