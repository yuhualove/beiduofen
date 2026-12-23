// 专业方向、科目包与「按专业复习」的本地数据层。
//
// 旧版的三篇示例笔记仍由 seed.js 创建，保证旧备份、旧进度和旧测试不受影响。
// 这里的新笔记包在用户第一次选择对应专业时懒加载，并且只追加仍缺失的笔记。

import { archiveCompletedSession } from './engine.js';

export const DEFAULT_PROFILE = Object.freeze({ majorId: null, subjects: Object.freeze([]) });

export function createDefaultProfile() {
  return { majorId: null, subjects: [] };
}

/**
 * 八大专业方向，16 门科目。每个科目绑定一篇笔记：
 * 传播学 / 生理学 / 管理学沿用初版示例，其余 13 篇来自下方 MAJOR_NOTE_BLUEPRINTS。
 */
export const MAJORS = [
  {
    id: 'media',
    name: '新闻传播学类',
    short: '新传',
    icon: '📣',
    tone: 'coral',
    blurb: '热点每天在变，传播的规律有迹可循。从议程设置到新闻真实，把新传核心概念背成自己的话。',
    subjects: [
      { name: '传播学', tagline: '议程设置 · 媒介效果', noteId: 'seed_note_1' },
      { name: '新闻学', tagline: '新闻价值 · 真实性', noteId: 'major_note_journalism' },
    ],
  },
  {
    id: 'medicine',
    name: '医学类',
    short: '医学',
    icon: '🩺',
    tone: 'teal',
    blurb: '名词多、机制绕，更要一组一组啃。先拿下神经与免疫的硬核基础，再回到厚厚的教材里。',
    subjects: [
      { name: '生理学', tagline: '神经元 · 动作电位', noteId: 'seed_note_2' },
      { name: '医学免疫学', tagline: '免疫应答 · 抗体', noteId: 'major_note_immunology' },
    ],
  },
  {
    id: 'management',
    name: '管理学类',
    short: '管理',
    icon: '📋',
    tone: 'violet',
    blurb: '从有限理性到激励理论，管理学不是背名词，而是学会用概念解释「人为什么这样工作」。',
    subjects: [
      { name: '管理学', tagline: '有限理性 · 决策', noteId: 'seed_note_3' },
      { name: '组织行为学', tagline: '激励 · 人性假设', noteId: 'major_note_organizational_behavior' },
    ],
  },
  {
    id: 'cs',
    name: '计算机类',
    short: '计算机',
    icon: '💻',
    tone: 'sky',
    blurb: '数据结构与计网是笔试和面试的常客。把定义、结构和过程拆成 10 题一组，比盯着书看有效得多。',
    subjects: [
      { name: '数据结构', tagline: '线性表 · 树 · 图', noteId: 'major_note_data_structures' },
      { name: '计算机网络', tagline: 'TCP/IP · 协议', noteId: 'major_note_computer_networks' },
    ],
  },
  {
    id: 'law',
    name: '法学类',
    short: '法学',
    icon: '⚖️',
    tone: 'gold',
    blurb: '法理搭建框架，宪法奠定底线。先准确区分概念，再用自己的话把规则讲清楚。',
    subjects: [
      { name: '法理学', tagline: '规则 · 权利 · 效力', noteId: 'major_note_jurisprudence' },
      { name: '宪法学', tagline: '根本法 · 基本权利', noteId: 'major_note_constitutional_law' },
    ],
  },
  {
    id: 'literature',
    name: '中国语言文学类',
    short: '中文',
    icon: '📖',
    tone: 'coral',
    blurb: '文学史要有脉络，现代汉语要有例子。把「谁、何时、什么特点」连成线，再难的名词也能想起来。',
    subjects: [
      { name: '中国古代文学', tagline: '诗经 · 诗词 · 小说', noteId: 'major_note_chinese_ancient_literature' },
      { name: '现代汉语', tagline: '语音 · 词汇 · 语法', noteId: 'major_note_modern_chinese' },
    ],
  },
  {
    id: 'education',
    name: '教育学类',
    short: '教育',
    icon: '🧑‍🏫',
    tone: 'mint',
    blurb: '理论多、人物多，最适合用「提出者 + 核心观点 + 关键词」的方式反复回忆。',
    subjects: [
      { name: '教育心理学', tagline: '学习理论 · 认知发展', noteId: 'major_note_educational_psychology' },
      { name: '教育学原理', tagline: '教育目的 · 教学原则', noteId: 'major_note_principles_of_education' },
    ],
  },
  {
    id: 'economics',
    name: '经济学类',
    short: '经济',
    icon: '📈',
    tone: 'violet',
    blurb: '图形背后的逻辑才是拿分关键。先把弹性、成本、乘数这些概念说清楚，再去做计算和论述。',
    subjects: [
      { name: '微观经济学', tagline: '供求 · 弹性 · 市场', noteId: 'major_note_microeconomics' },
      { name: '宏观经济学', tagline: 'GDP · 通胀 · 政策', noteId: 'major_note_macroeconomics' },
    ],
  },
];

// 自动生成「科目 → 所属专业」查询表；科目名在 16 门中必须唯一。
const SUBJECT_TO_MAJOR = new Map();
for (const major of MAJORS) {
  for (const subject of major.subjects) {
    SUBJECT_TO_MAJOR.set(subject.name, major);
  }
}

export const PRESET_SUBJECT_NAMES = new Set(SUBJECT_TO_MAJOR.keys());
export const PRESET_NOTE_IDS = new Set(MAJORS.flatMap((m) => m.subjects.map((s) => s.noteId)));

function makeNoteBlueprint({ id, subject, title, color, memory, definitions }) {
  const lines = definitions.map(([term, body]) => `**${term}**：${body}`).join('\n');
  return {
    id,
    title,
    subject,
    color,
    content: `# ${title}\n\n## 一句话记忆\n> ${memory}\n\n## 核心定义\n${lines}\n`,
  };
}

/** 13 篇新增示例笔记；每篇只有 7 条定义（即 7 个知识原子），不夹带列表考点。 */
export const MAJOR_NOTE_BLUEPRINTS = [
  makeNoteBlueprint({
    id: 'major_note_journalism',
    subject: '新闻学',
    title: '新闻学：新闻价值与真实性',
    color: 'coral',
    memory: '新闻价值判断「值不值得报」，新闻真实性守住「报得对不对」。',
    definitions: [
      ['新闻价值', '衡量事实能否成为新闻、能否引起受众共同兴趣的==客观标准==，通常包括时新性、重要性、显著性、接近性和趣味性等要素。'],
      ['新闻真实性', '新闻报道必须与客观事实相符，是新闻的==生命==；要求从事实的整体和联系中把握真实，坚持具体真实与总体真实的统一。'],
      ['时新性', '新闻事实在时间上应是==新近发生==的，在内容上应是受众尚未知晓的；时效性是时新性的重要要求。'],
      ['接近性', '新闻事实与受众在空间、利益、心理、年龄、职业等方面的==距离越近==，越能引起受众的关注。'],
      ['新闻客观性', '新闻报道应坚持==事实与意见分开==，以准确、公正、平衡的方式呈现事实，不加记者个人的偏见。'],
      ['新闻敏感', '新闻工作者及时识别、发现和判断新闻价值的==职业能力==，是政治敏感、业务经验与社会责任感的综合体现。'],
      ['媒介融合', '不同媒介形态在内容、渠道、平台、经营、管理等方面的==深度融合==，实现资源整合、内容兼融与传播互动的趋势。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_immunology',
    subject: '医学免疫学',
    title: '医学免疫学：免疫应答基础',
    color: 'teal',
    memory: '固有免疫先挡门，适应性免疫认准人；抗体是 B 细胞发出的「通缉令」。',
    definitions: [
      ['免疫', '机体识别和排除抗原性异物，维持自身生理平衡和稳定的功能，包括==免疫防御、免疫监视和免疫自稳==。'],
      ['抗原', '能刺激机体免疫系统产生免疫应答，并与免疫应答产物在体内外发生特异性结合的物质；具有==免疫原性==和免疫反应性。'],
      ['固有免疫', '生物体在种系发育和进化过程中形成的先天性防御机制，又称非特异性免疫，包括==屏障、细胞和分子成分==。'],
      ['适应性免疫', '淋巴细胞接受抗原刺激后活化、增殖、分化并产生效应分子或效应细胞的过程，具有==特异性、耐受性和记忆性==。'],
      ['抗体', 'B 细胞受抗原刺激后增殖分化为浆细胞所产生的、能与相应抗原==特异性结合==的免疫球蛋白。'],
      ['细胞因子', '由免疫细胞和某些非免疫细胞产生的小分子蛋白质，调节免疫应答、炎症反应和造血等，如==白细胞介素、干扰素==等。'],
      ['抗原呈递细胞', '能摄取、加工并处理抗原，将抗原信息以 MHC-抗原肽复合物形式呈递给 T 细胞的一类免疫细胞，如==树突状细胞、巨噬细胞==。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_organizational_behavior',
    subject: '组织行为学',
    title: '组织行为学：激励理论',
    color: 'violet',
    memory: '激励不是「给得多」，而是「给到需要上」。',
    definitions: [
      ['需要层次理论', '马斯洛提出，人的需要由低到高分为生理、安全、社交、尊重和自我实现五个层次；只有==未满足的需要==才会产生激励。'],
      ['双因素理论', '赫茨伯格提出，影响工作满意度的因素分为保健因素和激励因素；==保健因素==只能消除不满，==激励因素==才能产生满意和激励。'],
      ['期望理论', '弗鲁姆提出，激励力等于==效价乘以期望值==；人们倾向于从事能带来预期结果且结果对自己有吸引力的活动。'],
      ['公平理论', '亚当斯提出，员工不仅关心报酬的绝对量，更会将自己的==投入产出比==与他人的投入产出比进行比较，据此调整工作行为。'],
      ['强化理论', '斯金纳提出，行为的结果会反过来影响该行为再次发生的概率；通过==正强化、负强化、惩罚和消退==来塑造行为。'],
      ['X理论与Y理论', '麦格雷戈提出的两种相对的人性假设：X理论认为员工懒惰、回避责任，需严格监督；Y理论认为员工愿意==承担责任、能自我激励==。'],
      ['自我效能感', '班杜拉提出，个体对自己能否成功完成某一特定任务或行为能力的==判断与信念==，影响努力程度和坚持性。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_data_structures',
    subject: '数据结构',
    title: '数据结构：线性表、树与图',
    color: 'sky',
    memory: '栈是后进先出，队列是先进先出；树看层次，图看关系。',
    definitions: [
      ['栈', '只允许在==同一端（栈顶）==进行插入和删除操作的线性表，特点是==后进先出==（LIFO）。'],
      ['队列', '只允许在队尾插入、在队头删除的线性表，特点是==先进先出==（FIFO）。'],
      ['二叉搜索树', '若左子树非空，则左子树上所有结点的值均==小于==根结点的值；若右子树非空，则右子树上所有结点的值均==大于==根结点的值，左右子树也分别为二叉搜索树。'],
      ['堆', '一种完全二叉树，满足堆序性质：大根堆中每个结点的值都==不小于==其左右孩子，小根堆反之；常用于实现优先队列。'],
      ['哈希表', '根据关键字通过哈希函数直接计算存储地址的数据结构，理想情况下查找、插入和删除的平均时间复杂度为==O(1)==。'],
      ['图的遍历', '从图中某一顶点出发，按某种规则访问图中其余顶点且每个顶点仅访问一次的过程，主要有==深度优先搜索（DFS）和广度优先搜索（BFS）==。'],
      ['拓扑排序', '对有向无环图的所有顶点排成一个线性序列，使得对图中的任意一条有向边 (u, v)，u 在序列中都排在 v 的==前面==。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_computer_networks',
    subject: '计算机网络',
    title: '计算机网络：TCP/IP 基础',
    color: 'teal',
    memory: 'TCP 先握手再说话，UDP 不打招呼先发货；DNS 把名字换成地址。',
    definitions: [
      ['网络协议', '为网络中数据交换而制定的规则、标准和约定，通常由==语法、语义和时序==三要素组成。'],
      ['TCP', '传输控制协议，是==面向连接、可靠、基于字节流==的传输层协议，提供流量控制和拥塞控制。'],
      ['UDP', '用户数据报协议，是==无连接、不可靠、尽最大努力交付==的传输层协议，首部开销小，支持一对多通信。'],
      ['三次握手', 'TCP 建立连接时，客户端与服务器之间交换 SYN 和 ACK 报文的过程，用于确认双方的发送和接收能力并同步==初始序列号==。'],
      ['DNS', '域名系统，用于将便于记忆的域名转换为对应的 IP 地址，并支持==分布式、层次化==的域名解析。'],
      ['HTTP', '超文本传输协议，是应用层的==请求—响应==协议，用于在万维网上传输超文本等资源；HTTP 无状态，常用 Cookie 等机制维护状态。'],
      ['子网划分', '通过借用主机号的部分位作为==子网号==，把一个网络划分为若干较小子网，以提高 IP 地址利用率并便于管理。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_jurisprudence',
    subject: '法理学',
    title: '法理学：法律规则与法律关系',
    color: 'gold',
    memory: '规则管具体，原则管方向；权利与义务是法律关系的一体两面。',
    definitions: [
      ['法律规则', '由国家制定或认可、规定人们权利义务并以国家强制力保证实施的行为规范，通常由==假定条件、行为模式和法律后果==构成。'],
      ['法律原则', '为法律规则提供基础性、综合性原理和准则的规范，贯穿于法律体系或特定法律制度，具有==指导立法、司法和法律解释==的功能。'],
      ['法律关系', '由法律规范调整而形成的、以法律上的权利和义务为内容的社会关系，由==主体、客体和内容==三个要素构成。'],
      ['法律权利', '法律规范所确认和保障的、权利人可以为一定行为或要求他人为一定行为的==自由与利益==。'],
      ['法律责任', '因违反法定义务、约定义务或法律规定而应承担的==不利后果==，包括民事责任、行政责任和刑事责任等。'],
      ['法律效力', '法律的约束力，通常包括==对人、对事、空间和时间==四个方面的效力；法的效力位阶体现不同渊源之间的层级关系。'],
      ['法的溯及力', '新法颁布后对其生效以前发生的事件和行为是否适用的问题；现代法治通常坚持==法不溯及既往==原则，但有利于当事人的特别规定除外。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_constitutional_law',
    subject: '宪法学',
    title: '宪法学：国家制度与基本权利',
    color: 'coral',
    memory: '宪法是根本法，人大制度是根本政治制度，基本权利是公民的底线。',
    definitions: [
      ['宪法', '规定国家根本制度和根本任务、集中体现统治阶级意志和利益、具有==最高法律效力==的国家根本法。'],
      ['人民代表大会制度', '我国的==根本政治制度==，国家一切权力属于人民，人民通过民主选举产生各级人民代表大会，由其代表人民行使国家权力。'],
      ['公民基本权利', '由宪法确认和保障的公民享有的基本权利，包括==平等权、政治权利和自由、人身自由、宗教信仰自由、社会经济文化权利==等。'],
      ['全国人民代表大会', '我国==最高国家权力机关==，实行民主集中制，行使国家立法权、任免权、决定权和监督权等职权。'],
      ['宪法的修改', '由全国人民代表大会常务委员会或者五分之一以上的全国人民代表大会代表提议，并由全国人民代表大会以全体代表的==三分之二以上==的多数通过。'],
      ['依法治国', '广大人民群众在党的领导下，依照宪法和法律规定，通过各种途径和形式管理国家事务、经济文化事业和社会事务，保证国家各项工作都==依法进行==。'],
      ['国家尊重和保障人权', '我国宪法第 33 条确立的重要原则，要求国家机关在立法、执法、司法等活动中==尊重和保障==公民的基本权利和自由。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_chinese_ancient_literature',
    subject: '中国古代文学',
    title: '中国古代文学：从诗经到明清小说',
    color: 'amber',
    memory: '《诗经》现实、《楚辞》浪漫，唐诗宋词各领风骚，明清小说写尽人间。',
    definitions: [
      ['《诗经》', '我国最早的诗歌总集，收录西周初年至春秋中叶诗歌 305 篇，分为==风、雅、颂==三部分，多采用赋、比、兴手法。'],
      ['楚辞', '战国时期屈原等人在楚地民歌基础上创造的诗歌体裁，以==《离骚》==为代表，多用「兮」字，富于浪漫色彩。'],
      ['《史记》', '西汉司马迁撰写的==纪传体通史==，记述从上古传说中的黄帝到汉武帝时期的历史，被鲁迅誉为「史家之绝唱，无韵之《离骚》」。'],
      ['唐诗', '唐代诗歌的总称，是中国古典诗歌的高峰，分为初唐、盛唐、中唐、晚唐四期，代表诗人有==李白、杜甫、白居易==等。'],
      ['宋词', '宋代盛行的一种==长短句==抒情诗体，按风格大致分为婉约派与豪放派，代表人物有柳永、苏轼、李清照、辛弃疾等。'],
      ['元曲', '元代戏曲与散曲的合称，包括==杂剧和散曲==，代表作家有关汉卿、马致远、白朴、郑光祖等，杂剧有《窦娥冤》等。'],
      ['明清小说', '明清时期繁荣的叙事文学样式，有==章回体长篇小说==等，四大名著《三国演义》《水浒传》《西游记》《红楼梦》为代表。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_modern_chinese',
    subject: '现代汉语',
    title: '现代汉语：语音、词汇与语法',
    color: 'teal',
    memory: '普通话以北京语音为标准音；声调辨义、语素构词、辞格添彩。',
    definitions: [
      ['现代汉民族共同语', '以==北京语音==为标准音，以北方话为基础方言，以典范的现代白话文著作为语法规范的普通话。'],
      ['声调', '一个音节中具有区别意义作用的==音高变化==，普通话有阴平、阳平、上声、去声四个声调。'],
      ['语素', '语言中最小的==音义结合体==，是构成词的基本单位。'],
      ['词义', '词的词汇意义，是客观事物或现象在人们头脑中的==概括反映==，具有概括性、模糊性和民族性等特点。'],
      ['六书', '古人分析汉字造字和用字方法而归纳出的六种条例，即==象形、指事、会意、形声、转注、假借==。'],
      ['现代汉语方言', '现代汉语在不同地域形成的变体，大致可分为北方方言、吴方言、湘方言、赣方言、客家方言、闽方言、粤方言==七大方言==。'],
      ['辞格', '为提高语言表达效果而运用的具有特定结构方式的修辞格式，如==比喻、比拟、排比、夸张==等。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_educational_psychology',
    subject: '教育心理学',
    title: '教育心理学：学习理论与认知发展',
    color: 'violet',
    memory: '桑代克试错、巴甫洛夫信号、斯金纳强化、班杜拉观察。',
    definitions: [
      ['学习', '个体在特定情境下由于==练习或反复经验==而产生的行为或行为潜能的相对持久的变化。'],
      ['经典性条件作用', '巴甫洛夫提出的学习理论，中性刺激与非条件刺激多次结合后，中性刺激转化为==条件刺激==，能单独引起条件反应。'],
      ['操作性条件作用', '斯金纳提出的学习理论，行为的后果（强化、惩罚或消退）决定该行为发生的概率；==强化==是行为塑造的重要手段。'],
      ['观察学习', '班杜拉提出，个体通过观察他人的行为及其结果而进行的学习，包括==注意、保持、复制和动机==四个过程。'],
      ['最近发展区', '维果茨基提出，儿童现有发展水平与在成人指导或更有能力同伴帮助下可能达到的潜在发展水平之间的==差距==。'],
      ['认知发展阶段', '皮亚杰将儿童认知发展分为感知运动阶段、前运算阶段、具体运算阶段和形式运算阶段，各阶段具有不同的==思维特点==。'],
      ['学习迁移', '一种学习对另一种学习产生的==影响==，可以是正迁移或负迁移、顺向迁移或逆向迁移等。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_principles_of_education',
    subject: '教育学原理',
    title: '教育学原理：教育目的与教学原则',
    color: 'amber',
    memory: '教育目的定方向，教学原则指路子，教师成长是一辈子的事。',
    definitions: [
      ['教育目的', '国家或社会对教育所要培养的人的质量规格的==总要求==，是教育活动的出发点和归宿，具有导向、激励和评价功能。'],
      ['全面发展教育', '为促进人的德、智、体、美、劳等方面全面协调发展而实施的教育，通常包括==德育、智育、体育、美育和劳动技术教育==。'],
      ['教学原则', '根据一定的教学目的和对教学过程规律的认识而制定的指导教学工作的==基本准则==，如直观性、启发性、循序渐进、因材施教等原则。'],
      ['课程类型', '按不同标准划分的课程类别，如==学科课程与活动课程、分科课程与综合课程、必修课程与选修课程、显性课程与隐性课程==。'],
      ['教学工作的基本环节', '教师教学工作的基本流程，通常包括==备课、上课、作业布置与批改、课外辅导、学业成绩检查与评定==。'],
      ['德育原则', '教师对学生进行思想品德教育时必须遵循的基本要求，如导向性、疏导、知行统一、因材施教、==教育一致性与连贯性==等。'],
      ['教师专业发展', '教师通过职前培养、入职培训和在职研修等途径，不断提升==专业知识、专业能力和专业情意==，实现从新手到专家的持续成长过程。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_microeconomics',
    subject: '微观经济学',
    title: '微观经济学：供求、弹性与市场',
    color: 'coral',
    memory: '价格是信号：需求向下、供给向上，交点就是均衡。',
    definitions: [
      ['需求定律', '在其他条件不变时，商品价格上升，需求量减少；价格下降，需求量增加，即需求量与价格呈==反方向变动==。'],
      ['供给定律', '在其他条件不变时，商品价格上升，供给量增加；价格下降，供给量减少，即供给量与价格呈==同方向变动==。'],
      ['均衡价格', '一种商品的市场需求量与市场供给量相等时的价格，此时市场处于==供求平衡==状态，又称市场出清价格。'],
      ['需求价格弹性', '需求量变动对价格变动的反应程度，等于需求量变动百分比除以价格变动百分比；其绝对值大于、等于或小于 1 分别为==富有弹性、单位弹性和缺乏弹性==。'],
      ['机会成本', '把一种资源用于某种用途而放弃的其他用途中可能获得的==最大收益==，是决策时必须考虑的成本。'],
      ['边际效用递减规律', '在一定时期内，在其他商品消费量不变时，随着消费者对某种商品消费量的增加，其从该商品连续增加的每一消费单位中所得到的效用增量==递减==。'],
      ['完全竞争市场', '由大量买者和卖者构成、产品同质、信息完全、要素自由流动、厂商可自由进出，且每个厂商都是==价格接受者==的市场结构。'],
    ],
  }),
  makeNoteBlueprint({
    id: 'major_note_macroeconomics',
    subject: '宏观经济学',
    title: '宏观经济学：GDP、通胀与政策',
    color: 'teal',
    memory: 'GDP 看总量，通胀看物价，失业看冷暖；财政和货币政策是两只手。',
    definitions: [
      ['国内生产总值', '一定时期内（通常为一年）一国境内所生产的所有最终产品和服务的==市场价值总和==，通常用 GDP 表示；有生产法、收入法和支出法三种核算方法。'],
      ['通货膨胀', '一般价格水平==持续、普遍上涨==，货币购买力下降的经济现象；通常用消费者价格指数（CPI）等指标衡量。'],
      ['失业率', '失业人口占劳动力人口的比率，即失业者人数除以就业者与失业者人数之和，是衡量==劳动力市场状况==的重要指标。'],
      ['财政政策', '政府通过调整财政收入（税收、公债）和财政支出，影响总需求与就业水平、调节经济发展的宏观经济政策，分为==扩张性和紧缩性==财政政策。'],
      ['货币政策', '中央银行为实现宏观经济目标，通过调节货币供应量和利率等中介指标，影响总需求和经济活动的政策，常用工具包括==公开市场操作、再贴现率和法定存款准备金率==。'],
      ['乘数效应', '经济中某一变量的变化通过连锁反应引起总需求多倍变动的作用，如政府购买支出乘数等于 1 除以（1 减==边际消费倾向==）。'],
      ['自动稳定器', '又称内在稳定器，指经济系统本身的制度安排能够在经济波动时==自动调节总需求==、减少经济波动的机制，如累进所得税、失业保险和农产品价格支持等。'],
    ],
  }),
];

/** 13 篇新增笔记的 id，可用于校验 / 备份兼容。 */
export const MAJOR_NOTE_IDS = new Set(MAJOR_NOTE_BLUEPRINTS.map((note) => note.id));

export function getMajor(majorId) {
  return MAJORS.find((major) => major.id === majorId) || null;
}

export function getMajorForSubject(subjectName) {
  return SUBJECT_TO_MAJOR.get(subjectName) || null;
}

export function normalizeProfile(profile) {
  if (!profile || typeof profile !== 'object') return createDefaultProfile();
  const major = getMajor(profile.majorId);
  if (!major) return createDefaultProfile();
  const wanted = new Set(Array.isArray(profile.subjects) ? profile.subjects.map(String) : []);
  const subjects = major.subjects.map((subject) => subject.name).filter((name) => wanted.has(name));
  if (!subjects.length) return createDefaultProfile();
  return { majorId: major.id, subjects };
}

export function normalizeMajorsLoaded(value) {
  const valid = new Set(MAJORS.map((major) => major.id));
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(String).filter((id) => valid.has(id)))];
}

/** 当前有没有生效的专业范围。 */
export function hasActiveScope(state) {
  return Boolean(state?.profile?.majorId && getMajor(state.profile.majorId));
}

/**
 * 专业内笔记 + 用户自建的非预设科目笔记。
 * 例如选了计算机类，只显示「数据结构 / 计算机网络」的预设笔记，以及用户自己归到
 * 「实验心理学」「待归类」等非 16 门预设科目里的笔记；旧三科中的其他预设笔记隐藏。
 */
export function scopedNotes(state) {
  const notes = Array.isArray(state?.notes) ? state.notes : [];
  if (!hasActiveScope(state)) return notes;
  const allowed = new Set(state.profile.subjects);
  return notes.filter((note) => allowed.has(note.subject) || !PRESET_SUBJECT_NAMES.has(note.subject));
}

/** 简洁的范围文案，供各页面的 chip / 页脚使用。 */
export function scopeLabel(state) {
  if (!hasActiveScope(state)) return '全部示例';
  const major = getMajor(state.profile.majorId);
  const names = state.profile.subjects;
  const shortNames = names.map((name) => (name === '中国古代文学' ? '古代文学' : name));
  return `${major.short} · ${shortNames.join(' / ')}`;
}

export function scopePillLabel(state) {
  if (!hasActiveScope(state)) return '选专业';
  const major = getMajor(state.profile.majorId);
  return `${major.short} · ${state.profile.subjects.length} 科`;
}

/** 首次进入某专业时，把该专业的新笔记包懒加载进 state.notes；不会重复追加。 */
export function ensureMajorLoaded(state, majorId, now = Date.now()) {
  const major = getMajor(majorId);
  if (!major) return [];
  if (!Array.isArray(state.majorsLoaded)) state.majorsLoaded = [];
  if (state.majorsLoaded.includes(majorId)) return [];
  if (!Array.isArray(state.notes)) state.notes = [];

  const existing = new Set(state.notes.map((note) => note.id));
  const wantedIds = new Set(major.subjects.map((subject) => subject.noteId));
  const addedIds = [];
  for (const blueprint of MAJOR_NOTE_BLUEPRINTS) {
    if (!wantedIds.has(blueprint.id) || existing.has(blueprint.id)) continue;
    state.notes.push({
      id: blueprint.id,
      title: blueprint.title,
      subject: blueprint.subject,
      color: blueprint.color,
      content: blueprint.content,
      ink: [],
      createdAt: now,
      updatedAt: now,
    });
    addedIds.push(blueprint.id);
  }
  state.majorsLoaded.push(majorId);
  return addedIds;
}

/**
 * 选择专业 + 至少一门科目，加载缺失笔记并设置范围。
 * 若当前题组包含新范围之外的题，未完成的题组会放下（原子进度与 XP 保留）；
 * 已通关但尚未「收下」的题组会先自动归档，避免损失学习记录。
 */
export function setScope(state, selection, now = Date.now()) {
  const major = getMajor(selection?.majorId);
  if (!major) throw new Error('请先选择一个专业方向。');
  const profile = normalizeProfile({ majorId: major.id, subjects: selection?.subjects });
  if (!profile.majorId) throw new Error('请至少选择一门科目。');

  const addedNoteIds = ensureMajorLoaded(state, major.id, now);
  state.profile = profile;

  let droppedSession = false;
  let archivedSession = null;
  const session = state.activeSession;
  if (session && Array.isArray(session.noteIds)) {
    const allowed = new Set(scopedNotes(state).map((note) => note.id));
    const outside = session.noteIds.some((id) => !allowed.has(id));
    if (outside) {
      if (session.phase === 'complete') {
        archivedSession = archiveCompletedSession(state, session);
      } else {
        state.activeSession = null;
        droppedSession = true;
      }
    }
  }
  return { profile, addedNoteIds, droppedSession, archivedSession };
}

/** 清空专业范围：回到全部笔记（原来的三科 + 已经加载过的专业包 + 自建笔记）。 */
export function clearScope(state) {
  state.profile = createDefaultProfile();
  return state.profile;
}
