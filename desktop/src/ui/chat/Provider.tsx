import { Image, type ImageAsset } from "nsh";
import { Icon } from "../Icon";
import azure from "../../../assets/providers/azure.svg";
import baseten from "../../../assets/providers/baseten.svg";
import bedrock from "../../../assets/providers/bedrock.svg";
import cerebras from "../../../assets/providers/cerebras.svg";
import claude from "../../../assets/providers/claude-color.svg";
import cloudflare from "../../../assets/providers/cloudflare.svg";
import deepseek from "../../../assets/providers/deepseek.svg";
import fireworks from "../../../assets/providers/fireworks.svg";
import gemini from "../../../assets/providers/gemini-color.svg";
import copilot from "../../../assets/providers/githubcopilot.svg";
import groq from "../../../assets/providers/groq.svg";
import huggingface from "../../../assets/providers/huggingface.svg";
import kimi from "../../../assets/providers/kimi.svg";
import meta from "../../../assets/providers/meta.svg";
import minimax from "../../../assets/providers/minimax.svg";
import mistral from "../../../assets/providers/mistral.svg";
import nvidia from "../../../assets/providers/nvidia.svg";
import openai from "../../../assets/providers/openai.svg";
import opencode from "../../../assets/providers/opencode.svg";
import openrouter from "../../../assets/providers/openrouter.svg";
import qwen from "../../../assets/providers/qwen.svg";
import together from "../../../assets/providers/together.svg";
import vercel from "../../../assets/providers/vercel.svg";
import vertex from "../../../assets/providers/vertexai.svg";
import xai from "../../../assets/providers/xai.svg";
import xiaomi from "../../../assets/providers/xiaomimimo.svg";
import zai from "../../../assets/providers/zai.svg";

/** By the start of the provider's ID, which can have a plan or a region after it. */
const PROVIDERS: [id: string, name: string, logo: ImageAsset, own?: true][] = [
  ["anthropic", "Anthropic", claude, true],
  ["openai", "OpenAI", openai],
  ["github-copilot", "GitHub Copilot", copilot],
  ["google-vertex", "Vertex AI", vertex],
  ["google", "Google", gemini, true],
  ["xai", "xAI", xai],
  ["deepseek", "DeepSeek", deepseek],
  ["mistral", "Mistral", mistral],
  ["moonshotai", "Moonshot", kimi],
  ["kimi", "Moonshot", kimi],
  ["openrouter", "OpenRouter", openrouter],
  ["fireworks", "Fireworks", fireworks],
  ["groq", "Groq", groq],
  ["together", "Together", together],
  ["cerebras", "Cerebras", cerebras],
  ["meta", "Meta", meta],
  ["minimax", "MiniMax", minimax],
  ["zai", "Z.ai", zai],
  ["nvidia", "NVIDIA", nvidia],
  ["huggingface", "Hugging Face", huggingface],
  ["amazon-bedrock", "Bedrock", bedrock],
  ["azure", "Azure", azure],
  ["cloudflare", "Cloudflare", cloudflare],
  ["vercel", "Vercel", vercel],
  ["qwen", "Qwen", qwen],
  ["xiaomi", "Xiaomi", xiaomi],
  ["baseten", "Baseten", baseten],
  ["opencode", "OpenCode", opencode],
];
const find = (id: string) => PROVIDERS.find(([start]) => id.startsWith(start));
export const providerName = (id: string) => find(id)?.[1] ?? id;

export function ProviderLogo(props: { provider: string; size: number; color: string }) {
  return (
    <If when={find(props.provider)} else={<Icon name="bot" size={props.size} color={props.color} />}>
      {(p) => <Image src={p()[2]} style={{ width: props.size, height: props.size, tintColor: p()[3] ? undefined : props.color }} />}
    </If>
  );
}
