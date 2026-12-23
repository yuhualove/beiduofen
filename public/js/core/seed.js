// Demo course notes + a believable mid-day learning profile.
// Everything is local to the browser; no account or network is required.

import { compileNote } from './compiler.js';
import { DAY, HOUR, dayKey, shiftDayKey } from './utils.js';

export const SCHEMA_VERSION = 1;
export const DAILY_GOAL_XP = 30;

const NOTE_COLORS = ['coral', 'teal', 'violet'];

export const SEED_NOTE_BLUEPRINTS = [
  {
    title: '传播学：议程设置',
    subject: '传播学',
    color: 'coral',
    content: `# 传播学：议程设置

## 一句话记忆
> 媒体不直接告诉你「怎么想」，但能影响你「想什么」。

## 核心定义
**议程设置**：通过反复报道和突出某些议题，影响公众对这些议题重要性的认知。==大众传媒==的突出报道赋予议题显著性，公众随即调整自己的议题排序。
**媒介议程**：传媒机构每日筛选并编排的、被认为重要而值得报道的议题清单；它是传媒议程设置作用的起点。
**铺垫效果**：当媒体反复报道某一议题时，公众在评价相关人物或政策时更可能采用这一议题作为判断标准。==长期突出==会把某个议题变成评价的「尺子」。
**沉默的螺旋**：一种描述舆论形成的理论：人们因==害怕被孤立==而倾向于隐藏少数意见，使优势意见显得更强势，形成螺旋式放大。
**拟态环境**：大众传媒对象征性事件或信息进行==选择性加工==、重新加以结构化之后向人们提示的环境，而非对客观环境的镜子式再现。
**框架效果**：媒体通过==选择与强调==某些方面来界定议题的呈现方式，从而影响受众对议题的归因、判断与态度。
**媒介依赖**：受众越依赖媒介获取信息与满足需求，媒介对受众认知和态度的影响就可能越大。受众的==依赖程度==越高，媒介影响其认知和态度的机会越大。

## 三个层次
### 议程设置的三个层次
- 第一层 · 知晓：公众意识到某个议题的存在。
- 第二层 · 显著：公众认为这个议题很重要，愿意优先关注。
- 第三层 · 优先：公众在众多议题中把该议题排在最前，并据此安排行动。
- 补充：网络时代的反向议程设置：公众议题也可能反过来推动媒体报道。

## 研究脉络
### 议程设置研究的四个阶段
- 第一阶段 · 萌芽：20 世纪 20—40 年代，李普曼与拉斯韦尔等讨论媒介对议题认知的影响。
- 第二阶段 · 确立：1968 年麦库姆斯和肖的教堂山研究，1972 年正式提出议程设置假说。
- 第三阶段 · 拓展：研究从议题议程延伸到属性议程、铺垫效果与框架效果。
- 第四阶段 · 网络时代：关注反向议程设置、媒介间议程设置与算法推荐。

> 易错点：议程设置常被概括为「告诉公众想什么」，请和「沉默的螺旋」区分开。
`,
  },
  {
    title: '生理学：神经元与动作电位',
    subject: '生理学',
    color: 'teal',
    content: `# 生理学：神经元与动作电位

## 一句话记忆
> 静息靠 K⁺ 外流，动作靠 Na⁺ 内流；全或无，不衰减。

## 核心定义
**静息电位**：细胞未受刺激时，膜两侧存在的==内负外正==的电位差，主要由钾离子外流形成。
**动作电位**：细胞受到足够强的刺激后，膜电位在静息电位基础上发生的一次快速、可逆、==可传播==的电位变化。
**阈电位**：能够触发动作电位的临界膜电位值；去极化达到该水平时，电压门控钠通道大量开放，产生动作电位。
**“全或无”现象**：对单根神经纤维而言，刺激强度未达阈值时不产生动作电位，达到阈值时即产生==最大幅度==的动作电位，继续增大刺激强度幅度不再增加。
**兴奋性**：细胞或组织受到刺激后产生==动作电位==的能力，是衡量兴奋性的标志。
**局部电位**：由==阈下刺激==引起的、幅度较小且只沿细胞膜短距离衰减传播的电位变化，不能产生动作电位。
**钠钾泵**：细胞膜上的一种==主动转运==蛋白，消耗 ATP 将 Na⁺ 泵出细胞、K⁺ 泵入细胞，维持膜内外离子浓度差。

## 关键机制
### 动作电位的关键环节
- 去极化：Na⁺ 通道开放，Na⁺ 内流，膜电位由负变正。
- 复极化：Na⁺ 通道失活，K⁺ 通道开放，K⁺ 外流，膜电位恢复内负外正。
- 后超极化：膜电位短暂低于静息水平，随后由钠钾泵恢复离子分布。
- 不应期：兴奋后兴奋性降低的时期，分为绝对不应期与相对不应期。
### 影响动作电位传导速度的因素
- 纤维直径：直径越大，传导速度越快。
- 髓鞘：有髓纤维呈跳跃式传导，速度更快。
- 温度：一定范围内温度升高，传导速度加快。

> 一句话对比：静息电位主要是 K⁺ 外流，动作电位的上升支主要是 Na⁺ 内流。
`,
  },
  {
    title: '管理学：决策与有限理性',
    subject: '管理学',
    color: 'violet',
    content: `# 管理学：决策与有限理性

## 一句话记忆
> 现实里的管理者不是全知全能的「经济人」，而是追求「满意解」的「行政人」。

## 核心定义
**有限理性**：决策者受信息、时间和认知能力的限制，无法穷尽所有备选方案及其后果，只能追求“足够好”的==满意解==。
**满意原则**：在有限理性的约束下，决策者设定一套可接受的最低标准，找到第一个满足标准的方案便==停止搜索==。
**程序化决策**：针对重复出现、结构良好、有==现成规则==可循的问题所作的决策，常借助标准作业程序与制度。
**非程序化决策**：针对新颖、复杂、==没有先例==可循的问题所作的决策，通常需要更多判断与创造性。
**不确定性规避**：文化或个体在面对模糊与未知时感到威胁的程度，以及通过规则、制度或技术来避免这种威胁的倾向。
**理性决策**：决策者掌握完全信息、能计算所有方案的后果，并选择能带来==最大效用==的方案，又称“经济人”假设下的最优决策。
**直觉决策**：基于==经验与专业判断==以及潜意识快速形成的决策，适合时间紧迫、信息不全或需要快速反应的情境。

## 关键考点
### 有限理性的三个限制
- 信息不完全：决策者无法获得与决策有关的全部信息。
- 认知能力有限：人处理信息与计算的能力存在边界。
- 时间与成本约束：穷尽搜索需要的时间、金钱和机会成本过高。
### 提高决策质量的四个做法
- 明确问题：区分症状与真正的问题，先界定目标与边界条件。
- 扩大备选：尽可能多找方案，但为搜索设置截止时间。
- 验证假设：用数据与小范围试验检验关键假设，避免确认偏误。
- 复盘反馈：记录决策时的预期，事后对照结果并调整规则。

> 易错点：有限理性不是「不理性」，而是承认信息与认知有限之后，仍然有意识地选择满意方案。
`,
  },
];

/**
 * Build a fresh demo state. `now` is injectable so tests are calendar-safe.
 */
export function createSeedState(now = Date.now()) {
  const notes = SEED_NOTE_BLUEPRINTS.map((blueprint, index) => ({
    id: `seed_note_${index + 1}`,
    title: blueprint.title,
    subject: blueprint.subject,
    color: blueprint.color || NOTE_COLORS[index % NOTE_COLORS.length],
    content: blueprint.content,
    ink: [],
    createdAt: now - (4 - index) * DAY,
    updatedAt: now - (4 - index) * DAY,
  }));

  const progress = {};
  for (const note of notes) {
    const atoms = compileNote(note);
    atoms.forEach((atom, i) => {
      let entry = null;
      if (i < 3) {
        // Due now: each subject contributes three review candidates.
        entry = {
          box: [1, 2, 3][i],
          dueAt: now - [5, 2, 0.5][i] * HOUR,
          reps: i + 2,
          wrongCount: i === 0 ? 1 : 0,
          lastReviewedAt: now - DAY,
          lastWrongAt: i === 0 ? now - DAY : null,
        };
      } else if (i < 5) {
        // New: no progress record.
      } else if (i < 7) {
        entry = {
          box: i - 4,
          dueAt: now + (i === 5 ? 4 : 22) * HOUR,
          reps: 2,
          wrongCount: i === 5 ? 1 : 0,
          lastReviewedAt: now - 5 * HOUR,
          lastWrongAt: i === 5 ? now - 5 * HOUR : null,
        };
      } else {
        entry = {
          box: i === 7 ? 5 : 6,
          dueAt: now + (i === 7 ? 5 : 20) * DAY,
          reps: 4,
          wrongCount: 0,
          lastReviewedAt: now - 2 * DAY,
          lastWrongAt: null,
        };
      }
      if (entry) progress[atom.id] = entry;
    });
  }

  const history = {};
  history[dayKey(now)] = 20;
  const earlierXP = [45, 35, 40, 32, 0, 52];
  earlierXP.forEach((xp, i) => {
    history[shiftDayKey(now, -(i + 1))] = xp;
  });

  return {
    schema: SCHEMA_VERSION,
    notes,
    progress,
    sessions: [],
    activeSession: null,
    history,
    daily: {
      date: dayKey(now),
      xp: 20,
      goal: DAILY_GOAL_XP,
      groupsCompleted: 0,
      retryCleared: 1,
    },
    user: {
      name: '同学',
      xp: 640,
      streak: 4,
      bestStreak: 7,
      lastGoalDate: dayKey(now - DAY),
      totalCompleted: 4,
      perfectGroups: 1,
      retryClearedTotal: 12,
    },
    settings: { sound: true, reduceMotion: false },
    seq: { note: 10, session: 1 },
    profile: { majorId: null, subjects: [] },
    majorsLoaded: [],
    seededAt: now,
  };
}

export function getSeedNote(name = '传播学') {
  return SEED_NOTE_BLUEPRINTS.find((n) => n.subject === name) || SEED_NOTE_BLUEPRINTS[0];
}
