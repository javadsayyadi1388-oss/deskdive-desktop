import { Badge, checkLabel, checkTone } from "../components/ui";
import { useApp } from "../state/AppState";
import { ConfigV3Snippet, UnsupportedNotice } from "./Unsupported";

/**
 * Engine v0.6 removed `doctor --list-microphones` / `--test-microphone`.
 * Voice is now a routing topology (full_duplex / hybrid with a realtime
 * provider) in config v3; the only audio fact Desktop can show is what
 * `doctor --json` reports. The Notch dictation button is the browser
 * Web Speech API, not Engine voice, and is labeled as such there.
 */
export function VoiceManagement() {
  const { t, lang, connected, facts } = useApp();
  return (
    <div>
      <UnsupportedNotice
        titleEn="Voice is a routing topology in v0.6"
        titleFa="صدا در v0.6 یک توپولوژی مسیریابی است"
        bodyEn="Engine v0.6.0-rc1 removed the microphone list/test commands, so Desktop cannot enumerate or test microphones. Real-time voice runs through a full_duplex or hybrid topology with a realtime provider (openai-realtime, gemini-live, qwen-omni-realtime, minicpm-o-realtime or local-duplex) configured in deskdive.toml version = 3. Desktop does not simulate a voice session."
        bodyFa="موتور v0.6.0-rc1 فرمان‌های فهرست و آزمون میکروفون را حذف کرده است، پس Desktop نمی‌تواند میکروفون‌ها را فهرست یا آزمایش کند. صدای بلادرنگ از توپولوژی full_duplex یا hybrid با یک ارائه‌دهندهٔ بلادرنگ (openai-realtime، gemini-live، qwen-omni-realtime، minicpm-o-realtime یا local-duplex) در deskdive.toml با version = 3 اجرا می‌شود. Desktop نشست صدا را شبیه‌سازی نمی‌کند."
      >
        <ConfigV3Snippet
          lines={`[routing]
topology = "full_duplex"
duplex = { provider = "gemini_live" }`}
        />
      </UnsupportedNotice>
      {connected && (
        <p className="hint">
          {t("Doctor audio report: ", "گزارش صوتی doctor: ")}
          <span dir="auto">{facts.audio.detail}</span>{" "}
          <Badge tone={checkTone(facts.audio.state)}>{checkLabel(facts.audio.state, lang)}</Badge>
        </p>
      )}
    </div>
  );
}
