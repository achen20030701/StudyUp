/**
 * 白板图的数据契约：AI 产出一张图，落库与渲染共用。
 * 纯类型与校验，不碰 DOM；非法输入抛 Error（中文原因，可直接回传模型重试）。
 *
 * 四种图：
 * - draw：一张 SVG 整图直接看；
 * - steps：像老师翻白板一样分页亮出来；
 * - compare：对比表（2-4 列 × 若干对比维度，可带一句结论）；
 * - instance：代码/设置实例（≤10 行代码可带行标注，或 label/value 设置项）。
 */

/** 每页的一句话：真正的字画在图里对应位置（`<g data-say="N">`），这里是它的纯文字镜像 */
export interface DiagramStep {
  say: string;
}

/** 对比表（kind==="compare"）：items 2-4 列；每行 values 与 items 一一对齐 */
export interface CompareData {
  items: { name: string }[];
  rows: { aspect: string; values: string[] }[];
  /** 一句话结论 */
  bottom?: string;
}

/** 代码/设置实例（kind==="instance"） */
export interface InstanceData {
  title?: string;
  lang?: string;
  /** ≤10 行代码 */
  code?: string;
  /** 标注行（行号从 1 起，必须落在 code 行数内） */
  marks?: { line: number; note: string }[];
  /** 设置项形式 */
  rows?: { label: string; value: string }[];
}

/** 一张完整的白板图 */
export interface StoredDiagram {
  /** draw：整图直接看；steps：分步翻页；compare：对比表；instance：代码/设置实例 */
  kind: "draw" | "steps" | "compare" | "instance";
  /** 这张图在看什么 */
  title: string;
  /** 一句话描述（无障碍） */
  alt?: string;
  /**
   * 完整 <svg>…</svg>，含 viewBox。
   * draw/steps 必填；compare/instance 不画 SVG，可缺省（落库归一为 ""）。
   */
  svg: string;
  /** kind==="steps" 时必有，3-7 条 */
  steps?: DiagramStep[];
  /** kind==="compare" 时必有 */
  compare?: CompareData;
  /** kind==="instance" 时必有 */
  instance?: InstanceData;
}

/** svg 上限：12KB（与 AI 产出约束一致） */
const SVG_MAX_LENGTH = 12288;
/** steps 分页：最少 3 页、最多 7 页 */
const STEPS_MIN = 3;
const STEPS_MAX = 7;
/** compare 列数：最少 2、最多 4 */
const COMPARE_MIN_ITEMS = 2;
const COMPARE_MAX_ITEMS = 4;
/** instance 代码：最多 10 行 */
const CODE_MAX_LINES = 10;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 非空字符串（去首尾空白后非空），不改原值 */
function readNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`${field} 必须是字符串`);
  }
  if (value.trim() === "") {
    throw new Error(`${field} 不能为空`);
  }
  return value;
}

/** 可选字符串：给了就必须是非空字符串，没给返回 undefined */
function readOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return readNonEmptyString(value, field);
}

/** 校验 steps：kind==="steps" 时还要求 3..7 条；返回干净的 { say } 列表 */
function readSteps(value: unknown, strict: boolean): DiagramStep[] {
  if (!Array.isArray(value)) {
    throw new Error("steps 必须是数组");
  }
  if (strict && (value.length < STEPS_MIN || value.length > STEPS_MAX)) {
    throw new Error(`steps 必须是 ${STEPS_MIN} 到 ${STEPS_MAX} 条，当前 ${value.length} 条`);
  }
  return value.map((item, i) => {
    if (!isRecord(item)) {
      throw new Error(`steps[${i}] 必须是对象，形如 { "say": "……" }`);
    }
    return { say: readNonEmptyString(item.say, `steps[${i}].say`) };
  });
}

/** 校验 compare：items 2..4 列、rows 每行 values 与 items 对齐 */
function readCompare(value: unknown): CompareData {
  if (!isRecord(value)) {
    throw new Error('kind 为 "compare" 时必须给 compare（形如 { items, rows, bottom? }）');
  }

  const rawItems = value.items;
  if (!Array.isArray(rawItems)) {
    throw new Error("compare.items 必须是数组");
  }
  if (rawItems.length < COMPARE_MIN_ITEMS || rawItems.length > COMPARE_MAX_ITEMS) {
    throw new Error(
      `compare.items 必须是 ${COMPARE_MIN_ITEMS} 到 ${COMPARE_MAX_ITEMS} 列，当前 ${rawItems.length} 列`,
    );
  }
  const items = rawItems.map((item, i) => {
    if (!isRecord(item)) {
      throw new Error(`compare.items[${i}] 必须是对象，形如 { "name": "……" }`);
    }
    return { name: readNonEmptyString(item.name, `compare.items[${i}].name`) };
  });

  const rawRows = value.rows;
  if (!Array.isArray(rawRows)) {
    throw new Error("compare.rows 必须是数组");
  }
  const rows = rawRows.map((row, i) => {
    if (!isRecord(row)) {
      throw new Error(`compare.rows[${i}] 必须是对象，形如 { "aspect": "……", "values": […] }`);
    }
    const aspect = readNonEmptyString(row.aspect, `compare.rows[${i}].aspect`);
    const rawValues = row.values;
    if (!Array.isArray(rawValues)) {
      throw new Error(`compare.rows[${i}].values 必须是数组`);
    }
    if (rawValues.length !== items.length) {
      throw new Error(
        `compare.rows[${i}].values 必须有 ${items.length} 个值与 items 对齐，当前 ${rawValues.length} 个`,
      );
    }
    const values = rawValues.map((v, j) =>
      readNonEmptyString(v, `compare.rows[${i}].values[${j}]`),
    );
    return { aspect, values };
  });

  const result: CompareData = { items, rows };
  const bottom = readOptionalString(value.bottom, "compare.bottom");
  if (bottom !== undefined) {
    result.bottom = bottom;
  }
  return result;
}

/** 代码行数（结尾单个换行不算空行） */
function countCodeLines(code: string): number {
  return code.replace(/\n$/, "").split("\n").length;
}

/** 校验 instance：code 或 rows 至少一个；marks 行号必须落在 code 行数内 */
function readInstance(value: unknown): InstanceData {
  if (!isRecord(value)) {
    throw new Error('kind 为 "instance" 时必须给 instance（形如 { code, marks?, rows? }）');
  }

  const code = readOptionalString(value.code, "instance.code");
  const lineCount = code === undefined ? 0 : countCodeLines(code);
  if (code !== undefined && lineCount > CODE_MAX_LINES) {
    throw new Error(`instance.code 最多 ${CODE_MAX_LINES} 行，当前 ${lineCount} 行，请精简`);
  }

  let rows: InstanceData["rows"];
  if (value.rows !== undefined) {
    const rawRows = value.rows;
    if (!Array.isArray(rawRows)) {
      throw new Error("instance.rows 必须是数组");
    }
    rows = rawRows.map((row, i) => {
      if (!isRecord(row)) {
        throw new Error(`instance.rows[${i}] 必须是对象，形如 { "label": "……", "value": "……" }`);
      }
      return {
        label: readNonEmptyString(row.label, `instance.rows[${i}].label`),
        value: readNonEmptyString(row.value, `instance.rows[${i}].value`),
      };
    });
  }

  if (code === undefined && (rows === undefined || rows.length === 0)) {
    throw new Error('kind 为 "instance" 时 code 或 rows 至少给一个');
  }

  let marks: InstanceData["marks"];
  if (value.marks !== undefined) {
    if (code === undefined) {
      throw new Error("instance.marks 需要 code 才能标注行号（marks 与 code 配套）");
    }
    const rawMarks = value.marks;
    if (!Array.isArray(rawMarks)) {
      throw new Error("instance.marks 必须是数组");
    }
    marks = rawMarks.map((mark, i) => {
      if (!isRecord(mark)) {
        throw new Error(`instance.marks[${i}] 必须是对象，形如 { "line": 1, "note": "……" }`);
      }
      const line = mark.line;
      if (typeof line !== "number" || !Number.isInteger(line) || line < 1) {
        throw new Error(`instance.marks[${i}].line 必须是从 1 起的整数行号`);
      }
      if (line > lineCount) {
        throw new Error(
          `instance.marks[${i}].line 超出代码行数（1 到 ${lineCount}），当前 ${line}`,
        );
      }
      return { line, note: readNonEmptyString(mark.note, `instance.marks[${i}].note`) };
    });
  }

  const result: InstanceData = {};
  const title = readOptionalString(value.title, "instance.title");
  if (title !== undefined) {
    result.title = title;
  }
  const lang = readOptionalString(value.lang, "instance.lang");
  if (lang !== undefined) {
    result.lang = lang;
  }
  if (code !== undefined) {
    result.code = code;
  }
  if (marks !== undefined) {
    result.marks = marks;
  }
  if (rows !== undefined) {
    result.rows = rows;
  }
  return result;
}

/** draw/steps 共用的 svg 校验：完整 <svg>、带 viewBox、≤ 12KB（规则保持不变） */
function readSvg(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("svg 必须是字符串");
  }
  const svg = value;
  if (!/<svg[\s/>]/i.test(svg)) {
    throw new Error("svg 必须是完整的 <svg>…</svg> 文本");
  }
  if (!/viewBox/i.test(svg)) {
    throw new Error('svg 必须带 viewBox（形如 viewBox="0 0 720 300"）');
  }
  if (svg.length > SVG_MAX_LENGTH) {
    throw new Error(`svg 超过 12KB（${SVG_MAX_LENGTH} 字符），当前 ${svg.length} 字符，请精简`);
  }
  return svg;
}

/**
 * 校验 AI 产出的图：非法一律抛 Error（中文说明哪里不合法，可回传模型重试）。
 * 约束：kind 合法；title 非空；
 * - draw/steps：svg 必填（完整 <svg>、带 viewBox、≤ 12KB）；
 *   steps 图的 steps 3..7 条且每条 say 非空；draw 图的 steps 可省略；
 * - compare：compare 必填（items 2..4 列、rows 每条 values 与 items 对齐）；
 * - instance：instance 必填（code 或 rows 至少一个；marks 行号必须在 code 行数内）；
 * - compare/instance 不需要 svg（给了原样带走，缺省归一为 ""）。
 */
export function validateDiagram(input: unknown): StoredDiagram {
  if (!isRecord(input)) {
    throw new Error("图必须是一个对象，形如 { kind, title, svg, … }");
  }

  const kind = input.kind;
  if (
    kind !== "draw" &&
    kind !== "steps" &&
    kind !== "compare" &&
    kind !== "instance"
  ) {
    throw new Error(
      'kind 只能是 "draw"（整图）、"steps"（分步翻页）、"compare"（对比表）或 "instance"（代码实例）',
    );
  }

  const title = readNonEmptyString(input.title, "title");

  if (input.alt !== undefined && typeof input.alt !== "string") {
    throw new Error("alt 必须是字符串（一句话描述这张图）");
  }

  // svg：draw/steps 必填且按原规则查；compare/instance 不渲染 svg，给了就原样带上
  let svg: string;
  if (kind === "draw" || kind === "steps") {
    svg = readSvg(input.svg);
  } else {
    svg = typeof input.svg === "string" ? input.svg : "";
  }

  // steps：steps 图必有且 3..7 条；其余 kind 可省略，给了就只查每条 say 非空
  let steps: DiagramStep[] | undefined;
  if (kind === "steps") {
    if (input.steps === undefined) {
      throw new Error('kind 为 "steps" 时必须给 steps（3 到 7 条）');
    }
    steps = readSteps(input.steps, true);
  } else if (input.steps !== undefined) {
    steps = readSteps(input.steps, false);
  }

  // compare / instance：各自的数据块必填
  let compare: CompareData | undefined;
  if (kind === "compare") {
    compare = readCompare(input.compare);
  }
  let instance: InstanceData | undefined;
  if (kind === "instance") {
    instance = readInstance(input.instance);
  }

  const result: StoredDiagram = { kind, title, svg };
  if (typeof input.alt === "string") {
    result.alt = input.alt;
  }
  if (steps !== undefined) {
    result.steps = steps;
  }
  if (compare !== undefined) {
    result.compare = compare;
  }
  if (instance !== undefined) {
    result.instance = instance;
  }
  return result;
}

