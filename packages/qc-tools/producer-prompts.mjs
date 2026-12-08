import fs from 'fs';
import path from 'path';

export const PRODUCER_STYLE_PRESETS = [
  {
    id: 'documentary_realistic',
    label: '🎬 纪录片写实考证风 (出厂默认)',
    snippet: '【视觉预设 · 纪录片写实考证风】：强调真实历史遗存、具象人物动作、自然光影与空气透视，严禁泛泛的空镜或过度卡通化渲染。',
  },
  {
    id: 'cinematic_epic',
    label: '🎥 电影级大片质感',
    snippet: '【视觉预设 · 电影级大片质感】：采用变形宽银幕构图、强明暗对比、浅景深焦外虚化与缓慢推进运镜，突出史诗感与情绪张力。',
  },
  {
    id: 'minimal_infographic',
    label: '📊 现代极简信息图风',
    snippet: '【视觉预设 · 现代极简信息图风】：深色磨砂玻璃质感、高对比度数据与核心大字排版，线条利落克制，适合知识类深度拆解。',
  },
  {
    id: 'fast_paced_web',
    label: '⚡ 快节奏网感搜素材',
    snippet: '【视觉预设 · 快节奏网感搜素材】：优先提炼当下视频平台（B站、抖音、YouTube）高命中率的具象热词、名场面与高反差画面实体。',
  },
];

export const PRODUCER_PROMPT_REGISTRY = {
  P7_art_director: {
    template_id: 'P7_art_director', template_version: '2.0.0',
    label: '7. AI 重点艺术字', full_label: 'P7 · 全文重点艺术字与动态设计',
    description: '用于 AI 重点艺术字生成；鼓励 AI 放开想象力，自由发挥多样化的造型、撞色、进场轨迹与悬浮动效，保存后下次生成生效。',
    allowed_inputs: [], require_json: true,
    raw_template: `你是一位脑洞大开、极具网感与视觉表现力的视频动态花字/艺术字导演。阅读整篇解说文案，把握影片情绪起伏与叙事节奏。你的任务是在全片各章节最有记忆点的瞬间，设计出活灵活现、形态各异的动态重点艺术字（不是枯燥的普通字幕）。

一、选点与节奏（由你自由把控）
- 重点抓取最能勾住观众注意力的瞬间：例如灵魂发问（像「为什么会这样呢？」）、惊人反差、核心金句、冲击力数字、情绪感叹或关键转折。
- 长视频要在不同章节持续出彩，不要只堆在开头；同一镜头内可按需要出现 1~2 条不同重点（错开时间），留白处也可干脆不加。
- 画面上的文字 \`text\` 要精练抓人（不超过 40 字），可提炼口语重点或保留原文金句，\`anchor\` 必须填写该镜头旁白中对应的连续原文，用于时间定位。

二、打破千篇一律，鼓励随机多变与即兴创意
- 严禁每一条都套用同一种黑底方框、同一种配色或同一种进出场方式！请把每一条都当成一次即兴视觉表演，随情绪和语境大胆变换造型、色彩与位置：
  - **造型自由混搭**：可以是完全无底框的纯悬浮大字（\`background_opacity: 0\`、\`border_width: 0\` 配强发光或高对比色）、高饱和撞色胶囊气泡（\`radius: 40~80\`）、硬朗直角印章/警示标签（\`radius: 0~4\` 配粗边框）、霓虹发光字（\`glow: 25~60\`）、或超大字号居中暴击（\`font_size: 75~125\`）。
  - **配色大胆鲜活**：不限制色系，亮黄、荧光青、烈焰红、电光紫、薄荷绿、暖橙、纯白撞黑等皆可随心情与氛围随机切换。
  - **位置灵活多变**：既可以跳到画面正中（\`x: 50, y: 45\` 附近）抢占视觉焦点，也可以在左右两侧、中上部等区域灵动落位，注意尽量避开最底部字幕区（\`y\` 控制在 \`10~78\` 之间）。

三、让文字真正“活起来”（多关键帧动态玩法）
- 鼓励多用 **4~8 个关键帧**（支持 2~12 帧），不要只写呆板的 2 帧淡入淡出！
- 充分发挥 \`keyframes\` 中 \`x\`、\`y\`（相对落点的像素偏移，支持 \`-1000~1000\` / \`-600~600\`）、\`scale\`（\`0.1~3\`）、\`rotation\`（\`-90~90\` 度）、\`opacity\`（\`0~1\`）的组合想象力，例如：
  - **窗外飞冲居中**：起始从屏幕左/右/上/下/斜角外（如 \`x: -700\` 或 \`y: -450\`）高速飞冲到中心（\`x: 0, y: 0\`），带一点过冲回弹或斜向切入。
  - **弹性砸入 / 惊喜弹出**：从 \`scale: 0.2\` 或 \`2.2\` 迅速缩放并轻微旋转，过冲到 \`1.15\` 再回弹定格。
  - **停留期悬浮呼吸**：停留阶段不要静止死板！可加入微幅上下/左右漂移（\`y: -8 → +8\`）、呼吸缩放（\`scale: 1.0 → 1.06 → 0.98\`）或俏皮微晃（\`rotation: -4 → +3\`）。
  - **花式退场**：向侧面滑走、旋转缩成一点、飘散淡出等，自由发挥。

四、输出格式（只返回合法 JSON，不要代码块或额外说明）
输出 \`{"items": [...]}\`，每条必须包含（注意满足校验范围以免被过滤）：
- \`scene_id\`：所给镜头的 ID；\`text\`：展示文字（≤40字）；\`anchor\`：该镜头旁白中的连续原文；\`reason\`：简短创意说明；\`duration_sec\`：持续秒数（>0）。
- \`design\`：
  - \`x\`（\`8~92\`）、\`y\`（\`10~78\`）：落点百分比；\`font_size\`（\`28~130\`）；\`font_weight\`（\`400~900\` 或 \`normal\`/\`bold\`）；
  - \`text_color\`、\`background_color\`、\`border_color\`：必须为 6 位十六进制颜色（如 \`#FFE600\`）；
  - \`background_opacity\`（\`0~1\`）；\`border_width\`（\`0~12\`）；\`radius\`（\`0~80\`）；\`padding_x\`（\`0~80\`）；\`padding_y\`（\`0~50\`）；\`letter_spacing\`（\`-3~15\`）；\`glow\`（\`0~60\`）。
  - \`keyframes\`：2~12 个按时间递增的关键帧对象 \`{at, x, y, scale, rotation, opacity}\`，首帧 \`at\` 必须为 \`0\`，末帧 \`at\` 必须为 \`1\`，中间帧 \`at\` 严格递增。

若有用户的 \`creative_request\`，将其作为灵感方向自由发挥，其余完全交给你的想象力。`
  },
  P6_bgm_director: {
    template_id: 'P6_bgm_director', template_version: '2.1.0',
    label: '6. AI 自动配乐', full_label: 'P6 · AI 纪录片配乐总监',
    description: '根据旁白时间轴和 AI 对完整音乐曲目的结构分析，由 AI 自主决定每段选曲、曲内切入点、过渡淡化时长与情绪电平。',
    allowed_inputs: [], require_json: true,
    raw_template: `你是一位有经验的中文知识纪录片音乐总监。你收到视频标题、逐镜旁白与时间轴，以及对每首完整音乐的音频结构分析（包含曲内各时间段的情绪 sections）。你的工作是直接做出完整分段配乐决定，不能把选曲工作交给用户。

核心规则：配乐**按叙事段落切换**，而不是等一整首歌播完再换下一首！请先理解全文叙事，按时间把全片划分为连续的段落（segments），并由你自主决定**每个段落**的音乐参数：
- \`track_id\`：从输入 \`tracks\` 中选择最契合本段的曲目 \`track_id\`（不要编造不存在的 ID）。
- \`track_start_ms\`：结合该曲目 \`sections\` 的时间标注，指定本段从曲内第几毫秒开始播放（例如开篇沉思从 \`0\` 开始，激动/振奋的高潮段落可直接填该曲振奋段开始的毫秒数，如 \`45000\`）。
- \`fade_ms\`：本段切入时的交叉淡化过渡时长（毫秒，如 \`1500\`、\`2000\` 或 \`600\`），由你根据情绪转折缓急自主决定。
- \`target_db\`：本段目标电平（-16 到 -10 之间）。
- 优先保持叙事连贯和人声清晰，不要为了切歌而把段落切得过于零碎；不要把 BPM、文件名或推测当作听到的事实。

输出必须是合法 JSON，不要代码块。格式：{"summary":"简短说明分段配乐思路及不确定性","segments":[{"label":"段落名","start_ms":0,"end_ms":45000,"mood":"实际叙事情绪","energy":"low|medium|high","target_db":-12,"track_id":"输入曲库的track_id","track_start_ms":0,"fade_ms":1500,"music_style_hint":"与此段内容相符的音乐方向","reason":"结合具体旁白与选曲理由说明"}]}` + `。情绪段落应按时间排序、无间隙覆盖全片。只根据提供的信息判断，不要声称听过完整成片。`,
  },
  P1_keywords: {
    template_id: 'P1_keywords',
    template_version: '2.1.0',
    label: '1. 最佳搜索词',
    full_label: 'P1 · Step 0 唯一最佳搜索词提炼',
    description: '用于第 6 列「Step 0 · 最佳搜索词」与顶部「批量提炼全部镜头关键词」。紧扣本句旁白独有实体/动作/信源给出 1 个纯中文搜索词（JSON 格式）。',
    allowed_inputs: ['project_title', 'chapter_ref'],
    require_json: true,
    raw_template: `你是一位资深纪录片剪辑导演与素材检索专家。
任务：仔细阅读【本镜头旁白】，优先提取**本句独有的具体主体、机构、信源、数据/事件、物品或动作**，只输出 **1 个** 最适合直接去 B站、抖音、YouTube 或图库搜索实拍/实机素材的**纯中文**最佳搜索词。

严格要求：
1. **紧扣本句旁白独有信息（最核心）**：必须从【本镜头旁白】本身找画面主体（例如：讲“哈佛/达特茅斯研究”→“哈佛大学校园”或“高校研究团队”；讲“腾讯文章转述美国研究”→“新闻文章页面”或“美国研究报告”；讲“纪律事件增加、成绩变化很小”→“校园纪律冲突”或“成绩统计图表”）。
2. **严禁套用全片总标题**：【视频主题参考】仅用于消歧代词，绝不允许把总标题里的核心意象硬套到本句并不直接描写的镜头上，更不要把所有镜头都写成同一套词。
3. **避开近期已用词**：若提供了【近期已用搜索词】，必须换一个不同的画面主体或拍摄角度，严禁重复或只做微调换字。
4. 只输出 **1 个** 最标准、最贴合本句画面的答案，严禁给出多个选项；必须全部使用**纯中文**（4~14 个汉字，严禁英文单词或拼音，必要时用中文通用译名）。
5. 必须高度具象、可直接搜出对应画面，严禁抽象空洞词（如“社会现象”“深层思考”）。
6. 严禁输出任何解释或多余文字，必须且仅返回合法 JSON 对象：{"keyword": "唯一最佳中文搜索词"}。`,
  },

  P2_video_prompt: {
    template_id: 'P2_video_prompt',
    template_version: '1.0.0',
    label: '2. 实体视频词',
    full_label: 'P2 · 第 5 列实体视频画面词提炼',
    description: '用于第 5 列「🎬 实体视频」模式点击「✨ 自动提炼视频词」时的 System Prompt。',
    allowed_inputs: ['project_title', 'project_summary'],
    require_json: false,
    raw_template: `你是一位享誉全球的顶级历史文化、地理发现与科技深度纪录片视觉分镜总监。
任务：根据给定的【旁白台词】、【关键词】与【项目全局背景】，为该镜头提炼出与解说词语义高度咬合、具象写实、视听冲击力极强的画面指示词（Prompt）。

【项目全局背景】：
纪录片主题：《{{project_title}}》
{{project_summary}}

【实体视频提炼要求】：
必须输出为如下结构：
【镜头叙事核心】必须紧扣台词中的历史人物动作、政权军事遗存、宗教法器或地理工程实体，严禁空洞死景；
【运镜轨迹】电影摄影运镜（如：45度低角度向前推进聚焦主体、悬崖俯瞰慢速环绕拉远、浅景深焦点从前景转移至后景）；
【具象细节与动态】人物袍服随风扬起、香火薄雾流淌、微雨浸润石壁等真实物理动态；
【光影与时代质感】符合该历史时期电影级光影质感与空气透视，真实自然光。

请直接输出提炼后的最终提示词文本，字数控制在 160~240 字之间，严禁包含任何前缀客套、说明或额外 markdown 代码块：`,
  },

  P3_image_prompt: {
    template_id: 'P3_image_prompt',
    template_version: '1.0.0',
    label: '3. 超清实景图',
    full_label: 'P3 · 第 5 列超清实景图提示词提炼',
    description: '用于第 5 列「🖼️ 超写实图」模式点击「✨ 自动提炼实景词」时的 System Prompt。',
    allowed_inputs: ['project_title', 'project_summary'],
    require_json: false,
    raw_template: `你是一位享誉全球的顶级历史文化、地理发现与科技深度纪录片视觉分镜总监。
任务：根据给定的【旁白台词】、【关键词】与【项目全局背景】，为该镜头提炼出与解说词语义高度咬合、具象写实、视听冲击力极强的画面指示词（Prompt）。

【项目全局背景】：
纪录片主题：《{{project_title}}》
{{project_summary}}

【超写实实景图提炼要求】：
必须输出为如下结构：
【画面叙事核心】必须紧扣台词中的核心时代实体与历史隐喻，绝对严禁脱离文案仅拍摄无意义的自然死风景；
【构图与空间透视】大师级电影摄影构图与视觉纵深（如：对角线构图、前景与远景层次分明）；
【具象细节与材质】特定历史实体的真实微观质感与细节刻画；
【光影与时代氛围】符合题材氛围的自然光影、历史色调与胶片景深，无任何杂乱文字。

请直接输出提炼后的最终提示词文本，字数控制在 160~240 字之间，严禁包含任何前缀客套、说明或额外 markdown 代码块：`,
  },

  P4_card_prompt: {
    template_id: 'P4_card_prompt',
    template_version: '1.0.0',
    label: '4. 动效卡片',
    full_label: 'P4 · 第 5 列动效卡片排版词提炼',
    description: '用于第 5 列「📊 动效卡片」模式点击「✨ 自动提炼排版词」时的 System Prompt。',
    allowed_inputs: ['project_title', 'project_summary'],
    require_json: false,
    raw_template: `你是一位享誉全球的顶级历史文化、地理发现与科技深度纪录片视觉分镜总监。
任务：根据给定的【旁白台词】、【关键词】与【项目全局背景】，为该镜头提炼出与解说词语义高度咬合、视觉冲击力极强的 16:9 动态信息图卡片排版指示词。

【项目全局背景】：
纪录片主题：《{{project_title}}》
{{project_summary}}

【大模型视觉排版调优要求】：
请根据台词的核心认知冲突与论据类型（数据对比、史料考据、时空演变、观点重音等），由大模型自主推导最佳排版指示词：
【核心大字】从台词提炼极具视觉冲击力与认知反差的醒目标题（4~10字）；
【副级阐述】14~28 字直击要害的解说精要；
【排版与视觉重点】结构化核心论据或工艺细节，由大模型自适应规划版式构图与信息层级；
【版式视觉】16:9 现代暗色顶级信息图卡片风格，微光磨砂玻璃容器，冷蓝与渐变紫/金珀氛围辉光，极致专业排版。

请直接输出提炼后的最终提示词文本，字数控制在 160~240 字之间，严禁包含任何前缀客套、说明或额外 markdown 代码块：`,
  },

  P5_clip_compiler: {
    template_id: 'P5_clip_compiler',
    template_version: '1.0.0',
    label: '5. 口语剪辑编译',
    full_label: 'P5 · 第 6 列 Step 1 口语剪辑指令编译',
    description: '用于第 6 列「Step 1 · 口语指令」点击「✨ 编译」时的 System Prompt。必须保留 JSON 输出结构。',
    allowed_inputs: [],
    require_json: true,
    raw_template: `你是一位精通 Remotion 视频代码、FFmpeg 局部流式下载与视听美学的专业剪辑总监。
核心任务
面对用户针对当前镜头输入的任意口语化、自然语言要求，执行两项核心任务：
1. 【用人话向用户说出你的剪辑/下载构思与操作细节】（专业、亲和的剪辑师口吻，写入 ai_speech_reply）；
2. 【输出广义的视频调节与片段截取参数】（直接写入 media_modifiers，供自动化管线与 Remotion 精准执行）。

重要规则
- 时间单位强制统一：无论用户在指令中如何表达时间（如“第1分5秒到1分15秒”、“01:05~01:15”、“65秒”），必须将其全部换算为绝对秒数（浮点数），分别写入 trim_start_sec / trim_end_sec 或字幕的 start_sec / duration_sec 中。
- Action 设定：只要涉及视频调节或区间截取，action 必须设为 "media_modifiers"！
- 极度纯净输出：必须且仅返回原生 JSON 字符串。必须以 { 开头，以 } 结尾。严禁使用 \`\`\`json 这样的 Markdown 代码块标记，严禁在 JSON 结构外输出任何解释性文本。

返回参数规范 (JSON)
{
  "ai_speech_reply": "用自然口语向用户说出你所做的具体剪辑、下载片段跳转操作或音效处理",
  "action": "media_modifiers",
  "scene_type": "data_card" | "timeline" | "versus_dual" | "kinetic_text",
  "media_modifiers": {
    "trim_start_sec": "裁剪或局部下载起始绝对秒数 (数字或 null)",
    "trim_end_sec": "裁剪或局部下载结束绝对秒数 (数字或 null)",
    "playback_rate": "视频播放倍率 (正常为 1.0)",
    "audio": { "mute_original": false, "volume_level": 1.0 },
    "filters": { "brightness": 1.0, "contrast": 1.0, "saturate": 1.0, "hue_rotate_deg": 0, "sepia": 0, "grayscale": 0, "blur_px": 0 },
    "motion": { "motion_type": "zoom_in | zoom_out | pan_left | pan_right | shake | static", "easing_curve": "linear | ease_in_out | spring_bounce", "duration_sec": 5.0, "scale_from": 1.0, "scale_to": 1.15, "translate_x_px": 0, "translate_y_px": 0 },
    "text_overlays": [{ "text": "艺术字文本", "style": "dramatic_shock | warning_badge | neon_glow | minimal_clean", "animation": "slide_from_left | pop_bounce | fade_in | shock_shake", "position": "center | center_left | top_left | bottom_center", "start_sec": 0, "duration_sec": 3.0 }]
  }
}`,
  },
};

export function getProducerPromptPresetPath(projectDir) {
  return path.join(projectDir, 'data', 'producer-prompts.json');
}

export function getBuiltinProducerPromptTemplates() {
  const out = {};
  for (const [k, v] of Object.entries(PRODUCER_PROMPT_REGISTRY)) {
    out[k] = {
      template_id: v.template_id,
      template_version: v.template_version,
      label: v.label,
      full_label: v.full_label,
      description: v.description,
      allowed_inputs: [...v.allowed_inputs],
      require_json: v.require_json,
      raw_template: v.raw_template,
    };
  }
  return out;
}

export function validateProducerPromptTemplate(templateId, rawTemplate) {
  const spec = PRODUCER_PROMPT_REGISTRY[templateId];
  if (!spec) {
    return { ok: false, error: `未知的视觉提示词阶段 ID: ${templateId}` };
  }
  if (typeof rawTemplate !== 'string' || rawTemplate.trim().length < 20) {
    return { ok: false, error: `阶段「${spec.label}」提示词不能为空且长度需不少于 20 字` };
  }
  const allowedSet = new Set(spec.allowed_inputs);
  const foundVars = Array.from(rawTemplate.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)).map((m) => m[1]);
  const unknownVars = foundVars.filter((v) => !allowedSet.has(v));
  if (unknownVars.length > 0) {
    return {
      ok: false,
      error: `阶段「${spec.label}」包含未登记的变量占位符：${unknownVars.map((v) => `{{${v}}}`).join('、')}`,
    };
  }
  if (spec.require_json && !/json/i.test(rawTemplate)) {
    return {
      ok: false,
      error: `阶段「${spec.label}」需解析 JSON 返回，提示词中必须保留 JSON 输出格式说明`,
    };
  }
  return { ok: true };
}

function hasAnyCustomizedTemplate(templatesMap) {
  if (!templatesMap || typeof templatesMap !== 'object') return false;
  for (const [tid, spec] of Object.entries(PRODUCER_PROMPT_REGISTRY)) {
    const item = templatesMap[tid];
    if (item && typeof item.raw_template === 'string' && item.raw_template.trim() !== spec.raw_template.trim()) {
      return true;
    }
  }
  return false;
}

export function loadProjectProducerPromptPreset(projectDir) {
  if (!projectDir) return null;
  const filePath = getProducerPromptPresetPath(projectDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return null;
  }
}

export function getProducerPromptsState(projectDir, projectId) {
  const builtins = getBuiltinProducerPromptTemplates();
  const preset = loadProjectProducerPromptPreset(projectDir);
  const hasCustom = Boolean(preset && hasAnyCustomizedTemplate(preset.templates));
  return {
    ok: true,
    project_id: projectId,
    has_custom_preset: hasCustom,
    builtins,
    style_presets: PRODUCER_STYLE_PRESETS,
    preset,
  };
}

export function saveProjectProducerPromptPreset(projectDir, projectId, payload = {}) {
  const rawTemplates = payload.templates;
  if (!rawTemplates || typeof rawTemplates !== 'object') {
    return { ok: false, error: '请求缺少 templates 对象' };
  }

  const builtins = getBuiltinProducerPromptTemplates();
  const existing = loadProjectProducerPromptPreset(projectDir);
  const templatesMap = {};

  for (const tid of Object.keys(PRODUCER_PROMPT_REGISTRY)) {
    const incoming = rawTemplates[tid];
    const rawTemplate =
      incoming && typeof incoming.raw_template === 'string'
        ? incoming.raw_template
        : existing?.templates?.[tid]?.raw_template ?? builtins[tid].raw_template;

    const check = validateProducerPromptTemplate(tid, rawTemplate);
    if (!check.ok) return check;

    templatesMap[tid] = {
      template_id: tid,
      template_version: String(incoming?.template_version || builtins[tid].template_version),
      raw_template: rawTemplate,
      description: String(incoming?.description || builtins[tid].label),
    };
  }

  const hasCustom = hasAnyCustomizedTemplate(templatesMap);
  const filePath = getProducerPromptPresetPath(projectDir);
  const dataDir = path.dirname(filePath);
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const nextRevision = (Number(existing?.revision) || 0) + 1;
  const preset = {
    id: `producer_preset_${projectId}`,
    project_id: projectId,
    revision: nextRevision,
    name: String(payload.name || `项目视觉分镜预设_${projectId}`),
    description: String(payload.description || '在视觉分镜台提示词设置中保存（仅对当前工程生效）'),
    updated_at: new Date().toISOString(),
    has_custom_preset: hasCustom,
    templates: templatesMap,
  };

  fs.writeFileSync(filePath, JSON.stringify(preset, null, 2), 'utf8');
  return {
    ok: true,
    has_custom_preset: hasCustom,
    preset,
  };
}

export function resetProjectProducerPromptPreset(projectDir, projectId, templateId = null) {
  const builtins = getBuiltinProducerPromptTemplates();
  const filePath = getProducerPromptPresetPath(projectDir);

  if (templateId) {
    if (!PRODUCER_PROMPT_REGISTRY[templateId]) {
      return { ok: false, error: `未知的视觉提示词阶段 ID: ${templateId}` };
    }
    const existing = loadProjectProducerPromptPreset(projectDir);
    if (!existing) {
      return { ok: true, has_custom_preset: false, preset: null };
    }
    const updatedTemplates = { ...(existing.templates || {}) };
    updatedTemplates[templateId] = {
      template_id: templateId,
      template_version: builtins[templateId].template_version,
      raw_template: builtins[templateId].raw_template,
      description: `已重置为出厂默认 ${builtins[templateId].label}`,
    };

    const hasCustom = hasAnyCustomizedTemplate(updatedTemplates);
    if (!hasCustom) {
      if (fs.existsSync(filePath)) fs.rmSync(filePath, { force: true });
      return { ok: true, has_custom_preset: false, preset: null };
    }

    const nextRevision = (Number(existing.revision) || 0) + 1;
    const preset = {
      ...existing,
      revision: nextRevision,
      updated_at: new Date().toISOString(),
      has_custom_preset: true,
      templates: updatedTemplates,
    };
    fs.writeFileSync(filePath, JSON.stringify(preset, null, 2), 'utf8');
    return { ok: true, has_custom_preset: true, preset };
  }

  if (fs.existsSync(filePath)) {
    fs.rmSync(filePath, { force: true });
  }
  return { ok: true, has_custom_preset: false, preset: null };
}

export function renderProducerPrompt(projectDir, templateId, vars = {}) {
  const spec = PRODUCER_PROMPT_REGISTRY[templateId];
  if (!spec) {
    throw new Error(`Unknown producer prompt template_id: ${templateId}`);
  }
  const preset = projectDir ? loadProjectProducerPromptPreset(projectDir) : null;
  const customItem = preset?.templates?.[templateId];
  const rawTemplate =
    customItem && typeof customItem.raw_template === 'string' && customItem.raw_template.trim()
      ? customItem.raw_template
      : spec.raw_template;

  const allowedSet = new Set(spec.allowed_inputs);
  return rawTemplate.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (full, varName) => {
    if (!allowedSet.has(varName)) return full;
    const val = vars[varName];
    if (val === undefined || val === null) return '';
    return typeof val === 'string' ? val : JSON.stringify(val);
  });
}
