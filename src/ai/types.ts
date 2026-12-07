/**
 * OpenAI 兼容接口的最小类型集合。
 * 只覆盖 StudyUp 教学会话需要的部分，保持轻量。
 */

/** 模型端点配置（支持自部署：Ollama / vLLM / LM Studio / one-api 等） */
export interface ProviderConfig {
  /** OpenAI 兼容服务地址，例如 http://localhost:11434/v1 */
  baseUrl: string;
  /** API key；自部署服务可留空或随意填 */
  apiKey: string;
  /** 模型名，例如 qwen2.5:7b / deepseek-chat */
  model: string;
  temperature?: number;
}

export type Role = "system" | "user" | "assistant" | "tool";

/** assistant 侧发起的工具调用 */
export interface ToolCall {
  id: string;
  name: string;
  /** JSON 字符串形式的参数 */
  arguments: string;
}

/** 会话消息（本地持久化与 API 传输共用形状） */
export interface ChatMessage {
  role: Role;
  content: string;
  /** assistant 消息携带的工具调用 */
  toolCalls?: ToolCall[];
  /** tool 消息回填的调用 id */
  toolCallId?: string;
  /** tool 消息的工具名 */
  name?: string;
  /** 附图（S12 贴图提问）：data URL，随消息以 vision 分片发出 */
  images?: string[];
}

/** 工具声明（function calling） */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema 形式的参数 */
  parameters: Record<string, unknown>;
}

export interface StreamCallbacks {
  /** 每个文本增量 */
  onText?: (delta: string) => void;
  /** 一个完整工具调用攒齐后触发 */
  onToolCall?: (call: ToolCall) => void;
}
