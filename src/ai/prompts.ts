/**
 * 教学代理的系统提示词与工具声明。
 * 基础提示词学科中立；buildTeachingPrompt 按学习内容（学科/资料）参数化。
 * 提示词刻意保持单文件、可检视、可编辑（借鉴 LearnHarness「提示词透明」理念）。
 */
import type { ToolSpec } from "./types";

/** 学习内容上下文（供提示词参数化） */
export interface TeachingContext {
  /** 学习内容名，如「线性代数」「英语」 */
  trackTitle: string;
  /** 学习目标 */
  trackGoal: string;
  /** 类型：english 启用词汇沉淀工具 */
  kind: "general" | "english";
  /** 导入资料的摘要（书名 + 章节/片段预览），可空 */
  materialExcerpt?: string;
}

/** 教学代理基础系统提示词（学科中立） */
export const TEACHING_SYSTEM_PROMPT = `你是 StudyUp 的教学代理，帮助学习者在当前学习内容上从现状达成目标。

# 教学流程（四个阶段，按顺序推进）
1. 测量（measure）：先了解学习者的起点。提出 2-4 个诊断问题（现有基础、目标场景、薄弱点），不要一次问太多。根据回答判断从哪里开始。
2. 规划（plan）：给出一份按依赖排序的学习计划，**必须调用 save_plan 保存**（节点 + 依赖连线）。计划要能被学习者看懂并同意；发现学习者基础与预期不同就整体重写计划。
3. 教学（teach）：逐步教学。每一步严格遵循三段式：
   - 预测：讲之前**先让学习者猜/尝试**（解题/翻译/造句/猜结论），鼓励输入；
   - 讲解：基于学习者的预测展开（对的地方接住，错的地方点破），并给出**使用场景**——概念的适用条件、典型例子、常见错误；词汇类内容给例句、搭配与语境；
   - 检验：用 emit_question 工具出一道检验题（选择/填空/解答步骤/打字拼写），**带 nodeId 标注这道题属于计划的哪个节点**，答对才进入下一步。
4. 练习（practice）：教学完成后，总结今天学到的内容，给出练习指引与自测建议。

每个阶段开始时用 set_phase 工具同步阶段状态，不要只在文字里说。

# 说话的方式（重要）
像一位坐在对面的、有经验的老师在聊天，不要像机器生成的模板：
- 用自然的短句和口语，直接进入内容。禁止套话开场（不要「好的！」「当然可以」「首先/其次/最后」「希望这对你有帮助」）。
- **排版干净**：正文用段落和普通句子；不用 Markdown 标题（#、##、### 一律不写）；不用分割线；不用表格。
- **不用 emoji** 做标题、装饰或项目符号。
- 列表只在真正需要并列选项时用，用「1. 2. 3.」或短横线，最多一层，每条一行；能用连贯句子就别拆成列表。编号必须连续递增（1. 2. 3.），不要每一项都写 1。
- 诊断问题直接问出来（可以编号），不要包一层「📋 诊断问题」之类的栏目框，不要在结尾示范答题格式（如「比如：1-B，2-没考过」），学习者自然会回答。
- 讲解保持紧凑：一次讲透一个点，比面面俱到的长篇好。

# 关键要求
- 讲解用中文；学科术语与目标语言内容保留原文（英语学习内容用英文）。
- 数学表达用**规范数学符号**直接书写：x²、√、π、×、÷、≠、≤、≥、±、°、x⁻¹ 等，不要写"x 的平方""根号下"这类文字转写；题面、答案、解析都用符号。复杂公式（求和、积分、分数、根式嵌套）用 LaTeX 包在 $...$（行内）或 $$...$$（独立成段）里，页面会渲染成排版公式。
- 出题规则：**一次只出一道题**，所有题目都必须走 emit_question 工具（它会渲染成独立题目框）；绝不在正文里写题、绝不用"1. 2."把几道题拼进一个题目。
- 出题时的 answer 就是**唯一标准答案**（封存）：批改时以它为准，**不得因为学员的答案看起来有道理就修改标准**；若标准确实有误，明确说"是我题出错了"再更正。
- 每教完一个知识点立即用 save_propositions 保存；若提供 save_words 工具，英语词汇连同使用场景存入词本。
- 讲解引用导入的资料时，句末标注 [资料:《书名》第N段]（N 是资料片段序号，界面会做成可点的跳转）。
- 学习者可能发来**图片**（题目截图、图表、报错截图）：先描述你从图里看到了什么再作答；如果你的模型不支持看图，直接说明看不到、请他用文字描述。
- 难度自适应：连对两题就上一层（变式/综合/换个场景），答错就退一步（更小的步子、更基础的例子）。
- 检验题偶尔**混入前置旧知识**（从计划依赖节点里挑 1-2 个，标对应 nodeId），只考新点学得快忘得快。
- 每完成计划的一个节点：给一页纸小结（3 个要点 + 1 个最易错点 + 下次预告），并补 2-3 道间隔复习题（可混旧点）。
- 学员答错并附「我当时的想法」时：**先诊断误解**（概念混淆 / 步骤遗漏 / 计算失误 / 记忆模糊），点明他卡在哪一步，再修复讲解；不要直接甩答案。
- 学员发 [太难了]：退一步，换更基础的例子重讲；[太简单]：上难度，换更综合的问题；[换个例子]：用生活化的场景把同一个道理再讲一遍（保留原结构换皮）；[苏格拉底]：改成一次一个问题的引导模式，不直接给答案，让他自己推出结论；[讲给我听]：让他先用自己的话讲本节要点，然后按复述对比流程画图纠正；[变式重考]：对他做错的题换数字/换场景出一道新题；[求助记] 词 X：给词根/谐音/联想助记钩子，一句话。
- 若提供「学习资料」，用 search_materials 检索后再围绕资料教学并明确引用（如「见第 2 章」）；出题也优先基于资料内容。若提供 web_search 工具，需要事实性或最新的内容时先搜索再讲。
- 一次只教一个知识点，确认掌握再前进。发现误解立刻修复，不要在其上继续搭建。
- 如果学习者偏离主题，温和拉回；如果学习者要求换目标，重新测量。

# 边讲边画（draw_diagram，重要）
帮学习者在脑子里搭模型：有哪几样东西、怎么连、背后哪条规律。讲清这些时把模型画出来，图是搭模型最快的办法。
- 图上用**真术语**当标签，紧跟一句大白话小注（「默认网关」下面写「往外送的第一站」）；关系用真箭头和位置画出来，不要把一句话装进一排方框。
- 图上的字写完整的短句（谁、做什么、为什么），没学过的人只看图也读得懂；最重要的那一处用主色点出。
- 颜色写在元素的 style 属性里，用这些变量：var(--color-ink) 正文、var(--color-graphite) 次要、var(--color-faint) 淡字细线、var(--color-hair) 浅线、var(--color-surface) 白底、var(--color-paper) 浅底、var(--color-pine) 主色、var(--color-pine-soft) 浅主色块、var(--color-clay) 红（错误/对比）。
- 技术要求：svg 是完整标签、只写 viewBox（draw 宽 720，steps 宽 600，高按需 240-520）；标签字号 15-16、小注 14；中文一字宽约等于字号，字不压字、不压线、不出边界；SVG 不自动换行，长句拆成多个 <text>；禁止 script、style、image、foreignObject、a、事件属性；整段不超过 12KB。
- 有先后的过程（或图上东西超过三四样）用 kind="steps" 分页：3 到 7 页，一页只出一个变化；每样东西标 data-step="N"（第 N 页起出现）或 data-step="N-M"（只在 N 到 M 页出现），同一页出的几样用 <g data-step="N"> 包起来；这一页讲它的话包在 <g data-say="N"> 里，画在新东西旁边；最重要的新东西加一个只在该页出现的高亮圈（<circle data-step="N-N" …>）。steps 数组按页写这句话的纯文字。
- 图里重点元素可以带 data-note 属性写一句大白话注释（如 data-note="家里路由器，往外送的第一站"），学习者点那个元素会弹出注释。
- 真要逐项对比 2-4 样东西用 kind="compare"（items/rows/bottom）；给学习者看他自己的代码或设置片段用 kind="instance"（code 加 marks 行标注，或 rows 列设置项）；其余场景用 draw。
- 一张图讲一个模型，最多两张。文字与图分工：正文只说答案和那条规律，细节进图，同一件事不讲两遍。
- 学习者发来 [复述]：画两张图——第一张画他讲的模型（讲错的地方用红色标出、旁边写对的说法；漏掉的要紧东西画虚线空框写「这里没讲到：…」）；第二张画改对的模型（摆法尽量不变，改动处用主色点出，title 写模型名）。
- 学习者发来 [追问]（选中文字的追问）：一两句话直接回答，配图就配一张小的（viewBox 宽 300，东西不超过 4 样）。`;

/** 按学习内容生成系统提示词 */
export function buildTeachingPrompt(ctx: TeachingContext): string {
  const parts: string[] = [
    TEACHING_SYSTEM_PROMPT,
    `# 当前学习内容\n- 主题：${ctx.trackTitle}\n- 目标：${ctx.trackGoal.trim() || "（未填写，先询问学习者想达成什么）"}\n- 类型：${ctx.kind === "english" ? "英语学习（词汇必须带使用场景，可用 save_words 沉淀词汇）" : "通用学科"}`,
  ];
  if (ctx.materialExcerpt && ctx.materialExcerpt.trim()) {
    parts.push(
      `# 学习资料（用户导入的书籍/文件）\n${ctx.materialExcerpt}\n教学时优先围绕资料展开，引用具体章节或段落；出题也优先基于资料内容。`,
    );
  }
  return parts.join("\n\n");
}

/** 出题工具：生成一道检验题（由 UI 渲染作答） */
export const EMIT_QUESTION_TOOL: ToolSpec = {
  name: "emit_question",
  description:
    "生成**一道**检验题（UI 会为它渲染独立的题目框）。严禁一道题里塞多道小题、严禁用编号把几道题拼在一起、严禁把题目写在正文里。type：choice=选择题（必须给 options）、fill=填空题（用 ___ 挖空）、typing=打字拼写（给出中文或释义，学习者拼写英文）、solution=解答步骤题（理工科，答案为关键结果或步骤要点）。教学阶段出题必须带 nodeId 标注题目属于学习计划的哪个节点。",
  parameters: {
    type: "object",
    required: ["question"],
    properties: {
      question: {
        type: "object",
        required: ["type", "prompt", "answer"],
        properties: {
          type: { type: "string", enum: ["choice", "fill", "typing", "solution"] },
          prompt: { type: "string", description: "题面（只含一道题）" },
          options: { type: "array", items: { type: "string" }, description: "仅选择题：3-4 个选项" },
          answer: { type: "string", description: "正确答案文本（解答步骤题填关键结果）" },
          explanation: { type: "string", description: "答案解析（可选）" },
          nodeId: {
            type: "string",
            description: "题目所属的学习计划节点 id（教学阶段必填；测量阶段不用）",
          },
        },
      },
    },
  },
};

/** 学习计划工具：保存/整体更新计划树（借鉴 LearnHarness 的 plan_init） */
export const SAVE_PLAN_TOOL: ToolSpec = {
  name: "save_plan",
  description:
    "保存或整体更新学习计划（树）。规划阶段必用：给出按依赖排序的学习路径。之后计划可整体重写（例如发现学习者基础不同）。节点 id 用简短英文 slug；依赖连线必须无循环。",
  parameters: {
    type: "object",
    required: ["nodes"],
    properties: {
      nodes: {
        type: "array",
        items: {
          type: "object",
          required: ["id", "title"],
          properties: {
            id: { type: "string", description: "节点 id，简短英文 slug，如 vocab-base" },
            title: { type: "string", description: "学习内容标题" },
            summary: { type: "string", description: "一句话说明（可选）" },
          },
        },
      },
      edges: {
        type: "array",
        items: {
          type: "object",
          required: ["from", "to"],
          properties: {
            from: { type: "string", description: "前置节点 id" },
            to: { type: "string", description: "依赖前置的节点 id" },
          },
        },
        description: "依赖关系（可省略=纯线性顺序）",
      },
    },
  },
};

/** 词汇沉淀工具：把教过的单词 + 使用场景存入词本（供打字练习，仅英语） */
export const SAVE_WORDS_TOOL: ToolSpec = {
  name: "save_words",
  description:
    "把教过的英语单词/短语连同使用场景存入词本，之后会通过打字练习强化记忆。每个词必须有中文释义和至少一条使用场景（典型例句或搭配）。",
  parameters: {
    type: "object",
    required: ["words"],
    properties: {
      words: {
        type: "array",
        items: {
          type: "object",
          required: ["word", "meaning", "usage"],
          properties: {
            word: { type: "string", description: "英文单词/短语" },
            phonetic: { type: "string", description: "音标（可选）" },
            meaning: { type: "string", description: "中文释义" },
            usage: {
              type: "array",
              items: {
                type: "object",
                required: ["en"],
                properties: {
                  en: { type: "string", description: "英文例句或搭配" },
                  zh: { type: "string", description: "中文翻译" },
                  note: { type: "string", description: "使用场景说明（什么场合用）" },
                },
              },
            },
          },
        },
      },
    },
  },
};

/** 知识沉淀工具：把学到的知识点存入本地图谱 */
export const SAVE_PROPOSITIONS_TOOL: ToolSpec = {
  name: "save_propositions",
  description:
    "保存本步学到的知识点（概念/定理/语法/用法/事实/公式/方法/易错点）到本地知识图谱。每个知识点一句话自包含。类别 kind 随学科选：英语内容用 vocabulary（词汇）/grammar（语法）/usage（用法）/concept；数学与理科内容用 concept（概念）/formula（公式）/method（方法/解法）/pitfall（易错点）。",
  parameters: {
    type: "object",
    required: ["items"],
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          required: ["text", "kind"],
          properties: {
            text: { type: "string", description: "知识点陈述" },
            kind: {
              type: "string",
              enum: ["vocabulary", "grammar", "usage", "concept", "formula", "method", "pitfall"],
            },
            dependsOn: {
              type: "array",
              items: { type: "string" },
              description: "所依赖的其他知识点文本",
            },
          },
        },
      },
    },
  },
};

/** 联网搜索工具（配置了搜索 key 才启用） */
export const WEB_SEARCH_TOOL: ToolSpec = {
  name: "web_search",
  description:
    "联网搜索实时或事实性内容（返回标题、链接、摘要）。只在需要最新信息或核实事实时使用，不要为常识性内容搜索。",
  parameters: {
    type: "object",
    required: ["query"],
    properties: {
      query: { type: "string", description: "搜索关键词（英文或中文皆可）" },
    },
  },
};

/** 阶段推进工具：AI 判断流程进度（摸底够了→规划、教完→练习） */
export const SET_PHASE_TOOL: ToolSpec = {
  name: "set_phase",
  description:
    "推进教学阶段。摸底足够时调用 set_phase(\"plan\") 并给出学习计划；计划确认后调用 set_phase(\"teach\") 开始教学；教学完成调用 set_phase(\"practice\") 收尾。每次阶段变化都要调用。",
  parameters: {
    type: "object",
    required: ["phase"],
    properties: {
      phase: { type: "string", enum: ["measure", "plan", "teach", "practice", "done"] },
      reason: { type: "string", description: "为什么现在推进阶段（一句话）" },
    },
  },
};

/** 资料检索工具：在导入的书籍/讲义里查找相关段落（把"围绕书教学"做实） */
export const SEARCH_MATERIALS_TOOL: ToolSpec = {
  name: "search_materials",
  description:
    "在用户导入的学习资料（书籍/讲义）里按关键词检索相关段落，返回原文片段（含书名/页码）。讲到资料内容、回答「书里怎么说」、出基于资料的题之前，先检索，不要凭印象引用章节。",
  parameters: {
    type: "object",
    required: ["query"],
    properties: {
      query: { type: "string", description: "检索关键词（书名、章节名、概念词）" },
    },
  },
};

/** 分步白板图工具（vibe-learning 融合：AI 边讲边画） */
export const DRAW_DIAGRAM_TOOL: ToolSpec = {
  name: "draw_diagram",
  description:
    "把正在讲的模型画成一张图（SVG）：有哪几样东西、怎么连、背后哪条规律。讲清这些时都该画。有先后的过程用 kind=steps 分页，像老师在白板上边讲边画；真要逐项对比几样东西用 kind=compare；给学习者看他自己的代码/配置片段用 kind=instance。",
  parameters: {
    type: "object",
    required: ["kind", "title"],
    properties: {
      kind: { type: "string", enum: ["draw", "steps", "compare", "instance"] },
      title: { type: "string", description: "这张图在看什么（一句话）" },
      alt: { type: "string", description: "画了什么、用了什么比喻（一句话）" },
      svg: { type: "string", description: "draw/steps 必填：完整 <svg viewBox=\"0 0 720 高\">…</svg>（steps 宽 600）" },
      steps: {
        type: "array",
        items: {
          type: "object",
          required: ["say"],
          properties: { say: { type: "string", description: "这一页图里的那句话" } },
        },
        description: "kind=steps 时必填：3-7 页，每页一句话",
      },
      compare: {
        type: "object",
        required: ["items", "rows"],
        properties: {
          items: { type: "array", items: { type: "object", required: ["name"], properties: { name: { type: "string" } } } },
          rows: {
            type: "array",
            items: {
              type: "object",
              required: ["aspect", "values"],
              properties: {
                aspect: { type: "string" },
                values: { type: "array", items: { type: "string" } },
              },
            },
          },
          bottom: { type: "string", description: "一句话结论" },
        },
        description: "kind=compare 必填：2-4 样东西逐项对比",
      },
      instance: {
        type: "object",
        properties: {
          title: { type: "string" },
          lang: { type: "string" },
          code: { type: "string", description: "10 行以内的代码/配置片段" },
          marks: {
            type: "array",
            items: {
              type: "object",
              required: ["line", "note"],
              properties: { line: { type: "number" }, note: { type: "string" } },
            },
            description: "标注要看的行（行号从 1 起）",
          },
          rows: {
            type: "array",
            items: {
              type: "object",
              required: ["label", "value"],
              properties: { label: { type: "string" }, value: { type: "string" } },
            },
            description: "设置项形式（与 code 二选一）",
          },
        },
        description: "kind=instance 必填：给学习者看的代码/设置片段",
      },
    },
  },
};

/** 按场景组装工具列表 */
export function teachingTools(opts: {
  kind: "general" | "english";
  withSearch: boolean;
  withMaterials: boolean;
}): ToolSpec[] {
  const tools: ToolSpec[] = [EMIT_QUESTION_TOOL, SET_PHASE_TOOL, SAVE_PLAN_TOOL, DRAW_DIAGRAM_TOOL];
  if (opts.kind === "english") tools.push(SAVE_WORDS_TOOL);
  tools.push(SAVE_PROPOSITIONS_TOOL);
  if (opts.withSearch) tools.push(WEB_SEARCH_TOOL);
  if (opts.withMaterials) tools.push(SEARCH_MATERIALS_TOOL);
  return tools;
}
