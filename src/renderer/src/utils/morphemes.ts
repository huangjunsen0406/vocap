// Pure offline English morpheme (prefix / root / connector / suffix) analyzer & root-tree matcher.
// Provides zero-latency visual word-structure breakdown and same-root word discovery without AI.
import type { AiMorphemePart, WordItem } from '@shared/types'

interface AffixDef {
  form: string
  label: string
  meaning: string
}

interface RootDef {
  key: string
  variants: string[]
  meaning: string
  etymologyHint?: string
}

export interface MorphemeAnalysis {
  parts: AiMorphemePart[]
  rootKey?: string
  rootMeaning?: string
  summary?: string
  etymologyHint?: string
}

export interface RootRelatedEntry {
  word: string
  pos: string
  meaning: string
  wordId?: number
}

// Ordered longest-first at runtime to avoid premature short matches.
const PREFIXES: AffixDef[] = [
  { form: 'counter', label: 'counter-', meaning: '反，对抗' },
  { form: 'contra', label: 'contra-', meaning: '反对，相反' },
  { form: 'circum', label: 'circum-', meaning: '周围，环绕' },
  { form: 'super', label: 'super-', meaning: '超，在……之上' },
  { form: 'inter', label: 'inter-', meaning: '在……之间，相互' },
  { form: 'trans', label: 'trans-', meaning: '跨越，转移' },
  { form: 'under', label: 'under-', meaning: '在……之下，不足' },
  { form: 'extra', label: 'extra-', meaning: '超出，之外' },
  { form: 'intro', label: 'intro-', meaning: '向内，进入' },
  { form: 'retro', label: 'retro-', meaning: '向后，回溯' },
  { form: 'multi', label: 'multi-', meaning: '多，多种' },
  { form: 'micro', label: 'micro-', meaning: '微，极小' },
  { form: 'macro', label: 'macro-', meaning: '宏，大' },
  { form: 'hyper', label: 'hyper-', meaning: '过度，超' },
  { form: 'ultra', label: 'ultra-', meaning: '极度，超出' },
  { form: 'pseudo', label: 'pseudo-', meaning: '伪，假' },
  { form: 'quasi', label: 'quasi-', meaning: '准，半' },
  { form: 'photo', label: 'photo-', meaning: '光' },
  { form: 'hydro', label: 'hydro-', meaning: '水' },
  { form: 'thermo', label: 'thermo-', meaning: '热' },
  { form: 'neuro', label: 'neuro-', meaning: '神经' },
  { form: 'psych', label: 'psych-', meaning: '心理，精神' },
  { form: 'over', label: 'over-', meaning: '过度，在……之上' },
  { form: 'anti', label: 'anti-', meaning: '反，抗' },
  { form: 'auto', label: 'auto-', meaning: '自，自动' },
  { form: 'fore', label: 'fore-', meaning: '在前，预先' },
  { form: 'mono', label: 'mono-', meaning: '单，一' },
  { form: 'poly', label: 'poly-', meaning: '多' },
  { form: 'post', label: 'post-', meaning: '在……之后' },
  { form: 'semi', label: 'semi-', meaning: '半' },
  { form: 'tele', label: 'tele-', meaning: '远，远程' },
  { form: 'omni', label: 'omni-', meaning: '全，总' },
  { form: 'para', label: 'para-', meaning: '旁，辅助' },
  { form: 'mega', label: 'mega-', meaning: '巨，百万' },
  { form: 'mini', label: 'mini-', meaning: '小，微型' },
  { form: 'bene', label: 'bene-', meaning: '善，好' },
  { form: 'equi', label: 'equi-', meaning: '相等' },
  { form: 'dis', label: 'dis-', meaning: '不，分离，去除' },
  { form: 'mis', label: 'mis-', meaning: '错，误' },
  { form: 'non', label: 'non-', meaning: '非，无' },
  { form: 'pre', label: 'pre-', meaning: '在……之前，预先' },
  { form: 'pro', label: 'pro-', meaning: '向前，支持' },
  { form: 'sub', label: 'sub-', meaning: '在……下，次级' },
  { form: 'sur', label: 'sur-', meaning: '超过，在上' },
  { form: 'com', label: 'com-', meaning: '共同，完全' },
  { form: 'con', label: 'con-', meaning: '共同，一起' },
  { form: 'col', label: 'col-', meaning: '共同，一起' },
  { form: 'cor', label: 'cor-', meaning: '共同，相互' },
  { form: 'sym', label: 'sym-', meaning: '共同，相同' },
  { form: 'syn', label: 'syn-', meaning: '共同，综合' },
  { form: 'out', label: 'out-', meaning: '超出，向外' },
  { form: 'per', label: 'per-', meaning: '贯穿，完全' },
  { form: 'mal', label: 'mal-', meaning: '恶，不良' },
  { form: 'bio', label: 'bio-', meaning: '生命，生物' },
  { form: 'geo', label: 'geo-', meaning: '地，地球' },
  { form: 'eco', label: 'eco-', meaning: '生态，环境' },
  { form: 'neo', label: 'neo-', meaning: '新' },
  { form: 'uni', label: 'uni-', meaning: '单一' },
  { form: 'tri', label: 'tri-', meaning: '三' },
  { form: 'un', label: 'un-', meaning: '不，非，相反' },
  { form: 're', label: 're-', meaning: '再，回，重新' },
  { form: 'de', label: 'de-', meaning: '去除，向下，否定' },
  { form: 'in', label: 'in-', meaning: '向内；不，非' },
  { form: 'im', label: 'im-', meaning: '向内；不，非' },
  { form: 'il', label: 'il-', meaning: '不，非' },
  { form: 'ir', label: 'ir-', meaning: '不，非' },
  { form: 'en', label: 'en-', meaning: '使成为，置于……内' },
  { form: 'em', label: 'em-', meaning: '使成为，置于……内' },
  { form: 'ex', label: 'ex-', meaning: '出，向外；前任' },
  { form: 'co', label: 'co-', meaning: '共同，合作' },
  { form: 'bi', label: 'bi-', meaning: '二，双' },
  { form: 'ad', label: 'ad-', meaning: '向，朝，加强' },
  { form: 'ab', label: 'ab-', meaning: '离开，偏离' },
  { form: 'ob', label: 'ob-', meaning: '面对，反对' },
  { form: 'ac', label: 'ac-', meaning: '向，加强' },
  { form: 'af', label: 'af-', meaning: '向，加强' },
  { form: 'ap', label: 'ap-', meaning: '向，加强' },
  { form: 'at', label: 'at-', meaning: '向，加强' },
  { form: 'di', label: 'di-', meaning: '分开，二' },
  { form: 'up', label: 'up-', meaning: '向上' }
]

const SUFFIXES: AffixDef[] = [
  { form: 'ability', label: '-ability', meaning: '……的能力/性质' },
  { form: 'ibility', label: '-ibility', meaning: '……的能力/性质' },
  { form: 'ization', label: '-ization', meaning: '……化（名词）' },
  { form: 'isation', label: '-isation', meaning: '……化（名词）' },
  { form: 'ational', label: '-ational', meaning: '……的（形容词）' },
  { form: 'logical', label: '-logical', meaning: '……学的' },
  { form: 'graphy', label: '-graphy', meaning: '书写，记录，学科' },
  { form: 'phobia', label: '-phobia', meaning: '恐惧症' },
  { form: 'cracy', label: '-cracy', meaning: '统治，政体' },
  { form: 'metry', label: '-metry', meaning: '测量法' },
  { form: 'meter', label: '-meter', meaning: '测量仪，计' },
  { form: 'scope', label: '-scope', meaning: '观察镜，仪' },
  { form: 'graph', label: '-graph', meaning: '写，画，图表' },
  { form: 'ative', label: '-ative', meaning: '有……倾向的' },
  { form: 'ition', label: '-ition', meaning: '行为，状态（名词）' },
  { form: 'ation', label: '-ation', meaning: '行为，过程（名词）' },
  { form: 'ology', label: '-ology', meaning: '学，学科，研究' },
  { form: 'logy', label: '-logy', meaning: '学，研究' },
  { form: 'ment', label: '-ment', meaning: '行为，结果（名词）' },
  { form: 'ness', label: '-ness', meaning: '性质，状态（名词）' },
  { form: 'tion', label: '-tion', meaning: '行为，状态（名词）' },
  { form: 'sion', label: '-sion', meaning: '行为，状态（名词）' },
  { form: 'ance', label: '-ance', meaning: '性质，状态（名词）' },
  { form: 'ence', label: '-ence', meaning: '性质，状态（名词）' },
  { form: 'ancy', label: '-ancy', meaning: '性质，状态（名词）' },
  { form: 'ency', label: '-ency', meaning: '性质，状态（名词）' },
  { form: 'able', label: '-able', meaning: '可……的，能……的' },
  { form: 'ible', label: '-ible', meaning: '可……的，能……的' },
  { form: 'ious', label: '-ious', meaning: '充满……的（形容词）' },
  { form: 'eous', label: '-eous', meaning: '有……性质的' },
  { form: 'less', label: '-less', meaning: '无……的，缺乏' },
  { form: 'ship', label: '-ship', meaning: '身份，关系，状态' },
  { form: 'hood', label: '-hood', meaning: '时期，状态，群体' },
  { form: 'ward', label: '-ward', meaning: '朝……方向' },
  { form: 'wise', label: '-wise', meaning: '在……方面，以……方式' },
  { form: 'like', label: '-like', meaning: '像……的' },
  { form: 'cide', label: '-cide', meaning: '杀，杀害' },
  { form: 'crat', label: '-crat', meaning: '统治者，支持者' },
  { form: 'ical', label: '-ical', meaning: '……的（形容词）' },
  { form: 'ity', label: '-ity', meaning: '性质，状态（名词）' },
  { form: 'ism', label: '-ism', meaning: '主义，学说，现象' },
  { form: 'ist', label: '-ist', meaning: '……者，专家' },
  { form: 'ive', label: '-ive', meaning: '有……倾向的（形容词）' },
  { form: 'ous', label: '-ous', meaning: '充满……的（形容词）' },
  { form: 'ful', label: '-ful', meaning: '充满……的' },
  { form: 'ize', label: '-ize', meaning: '使……化（动词）' },
  { form: 'ise', label: '-ise', meaning: '使……化（动词）' },
  { form: 'ify', label: '-ify', meaning: '使成为，使……化' },
  { form: 'ate', label: '-ate', meaning: '使成为；具有……的' },
  { form: 'ant', label: '-ant', meaning: '……的；……者' },
  { form: 'ent', label: '-ent', meaning: '……的；……者' },
  { form: 'ary', label: '-ary', meaning: '与……有关的；场所' },
  { form: 'ory', label: '-ory', meaning: '与……有关的；场所' },
  { form: 'ure', label: '-ure', meaning: '行为，结果（名词）' },
  { form: 'age', label: '-age', meaning: '状态，集合，费用' },
  { form: 'dom', label: '-dom', meaning: '领域，状态' },
  { form: 'ian', label: '-ian', meaning: '……专家，……人' },
  { form: 'ial', label: '-ial', meaning: '……的（形容词）' },
  { form: 'ish', label: '-ish', meaning: '略带……的，像……的' },
  { form: 'ic', label: '-ic', meaning: '……的（形容词）' },
  { form: 'al', label: '-al', meaning: '……的；行为' },
  { form: 'er', label: '-er', meaning: '……者，器具' },
  { form: 'or', label: '-or', meaning: '……者，器具' },
  { form: 'ee', label: '-ee', meaning: '受动者，……人' },
  { form: 'ly', label: '-ly', meaning: '……地（副词）' },
  { form: 'ty', label: '-ty', meaning: '性质，状态（名词）' },
  { form: 'ry', label: '-ry', meaning: '行为，场所，集合' },
  { form: 'fy', label: '-fy', meaning: '使……化' },
  { form: 'en', label: '-en', meaning: '使成为；由……制成' },
  { form: 'y', label: '-y', meaning: '状态，性质，……的' }
]

const ROOTS: RootDef[] = [
  {
    key: 'termin',
    variants: ['termin', 'term'],
    meaning: '边界，终点，限制',
    etymologyHint: '源自拉丁语 terminus（边界、终点）'
  },
  {
    key: 'quir',
    variants: ['quir', 'quest', 'quer', 'quisit'],
    meaning: '寻求，询问',
    etymologyHint: '源自拉丁语 quaerere（寻求、询问）'
  },
  {
    key: 'log',
    variants: ['log', 'loqu', 'locut'],
    meaning: '言辞，理性，学科',
    etymologyHint: '源自希腊语 logos（言辞、理性）'
  },
  {
    key: 'dict',
    variants: ['dict', 'dic'],
    meaning: '说，宣称',
    etymologyHint: '源自拉丁语 dicere（说）'
  },
  {
    key: 'duc',
    variants: ['duct', 'duc'],
    meaning: '引导，带来',
    etymologyHint: '源自拉丁语 ducere（引导）'
  },
  {
    key: 'fac',
    variants: ['fact', 'fect', 'fic', 'fac'],
    meaning: '做，制造',
    etymologyHint: '源自拉丁语 facere（做、制造）'
  },
  {
    key: 'fer',
    variants: ['fer', 'lat'],
    meaning: '携带，带来，承受',
    etymologyHint: '源自拉丁语 ferre（携带）'
  },
  {
    key: 'form',
    variants: ['form'],
    meaning: '形状，形成',
    etymologyHint: '源自拉丁语 forma（形状）'
  },
  {
    key: 'graph',
    variants: ['graph', 'gram'],
    meaning: '写，画，记录',
    etymologyHint: '源自希腊语 graphein（写、刻）'
  },
  {
    key: 'ject',
    variants: ['ject'],
    meaning: '投掷，抛',
    etymologyHint: '源自拉丁语 jacere（投掷）'
  },
  {
    key: 'lect',
    variants: ['lect', 'leg', 'lig'],
    meaning: '选择，收集，读',
    etymologyHint: '源自拉丁语 legere（收集、读）'
  },
  {
    key: 'loc',
    variants: ['loc'],
    meaning: '地方，位置',
    etymologyHint: '源自拉丁语 locus（地点）'
  },
  {
    key: 'manu',
    variants: ['manu', 'man'],
    meaning: '手，手工',
    etymologyHint: '源自拉丁语 manus（手）'
  },
  {
    key: 'mit',
    variants: ['miss', 'mit'],
    meaning: '送，派，放',
    etymologyHint: '源自拉丁语 mittere（发送）'
  },
  {
    key: 'mot',
    variants: ['mob', 'mot', 'mov'],
    meaning: '移动，推动',
    etymologyHint: '源自拉丁语 movere（移动）'
  },
  {
    key: 'morph',
    variants: ['morph'],
    meaning: '形态，形状',
    etymologyHint: '源自希腊语 morphe（形态）'
  },
  { key: 'nov', variants: ['nov'], meaning: '新', etymologyHint: '源自拉丁语 novus（新的）' },
  {
    key: 'path',
    variants: ['path', 'pass'],
    meaning: '感受，痛苦，情感',
    etymologyHint: '源自希腊语 pathos（感受、痛苦）'
  },
  {
    key: 'ped',
    variants: ['ped', 'pod'],
    meaning: '足，行走；儿童',
    etymologyHint: '源自拉丁语 pes / 希腊语 pais'
  },
  {
    key: 'pel',
    variants: ['puls', 'pel'],
    meaning: '驱动，推',
    etymologyHint: '源自拉丁语 pellere（推动）'
  },
  {
    key: 'pend',
    variants: ['pend', 'pens'],
    meaning: '悬挂，称量，支付',
    etymologyHint: '源自拉丁语 pendere（悬挂、称量）'
  },
  { key: 'phon', variants: ['phon'], meaning: '声音', etymologyHint: '源自希腊语 phone（声音）' },
  {
    key: 'port',
    variants: ['port'],
    meaning: '运送，携带，港口',
    etymologyHint: '源自拉丁语 portare（搬运）'
  },
  {
    key: 'pos',
    variants: ['posit', 'pon', 'pos'],
    meaning: '放置，摆放',
    etymologyHint: '源自拉丁语 ponere（放置）'
  },
  {
    key: 'press',
    variants: ['press'],
    meaning: '压，按',
    etymologyHint: '源自拉丁语 premere（按压）'
  },
  {
    key: 'rupt',
    variants: ['rupt'],
    meaning: '破裂，打断',
    etymologyHint: '源自拉丁语 rumpere（打破）'
  },
  {
    key: 'scrib',
    variants: ['script', 'scrib'],
    meaning: '写，记录',
    etymologyHint: '源自拉丁语 scribere（写）'
  },
  {
    key: 'sect',
    variants: ['sect', 'seg'],
    meaning: '切割，划分',
    etymologyHint: '源自拉丁语 secare（切割）'
  },
  {
    key: 'sens',
    variants: ['sens', 'sent'],
    meaning: '感觉，感知',
    etymologyHint: '源自拉丁语 sentire（感觉）'
  },
  {
    key: 'sequ',
    variants: ['secut', 'sequ', 'sue'],
    meaning: '跟随，继续',
    etymologyHint: '源自拉丁语 sequi（跟随）'
  },
  {
    key: 'serv',
    variants: ['serv'],
    meaning: '服务，保持，守护',
    etymologyHint: '源自拉丁语 servare（守护、服务）'
  },
  {
    key: 'sign',
    variants: ['sign'],
    meaning: '记号，标记，签署',
    etymologyHint: '源自拉丁语 signum（标记）'
  },
  {
    key: 'simil',
    variants: ['simil', 'simul', 'sembl'],
    meaning: '相似，相同',
    etymologyHint: '源自拉丁语 similis（相似）'
  },
  {
    key: 'solv',
    variants: ['solut', 'solv'],
    meaning: '松开，溶解，解决',
    etymologyHint: '源自拉丁语 solvere（解开）'
  },
  {
    key: 'spect',
    variants: ['spect', 'spic', 'spec'],
    meaning: '看，观察',
    etymologyHint: '源自拉丁语 specere（看）'
  },
  {
    key: 'spir',
    variants: ['spir'],
    meaning: '呼吸，精神',
    etymologyHint: '源自拉丁语 spirare（呼吸）'
  },
  {
    key: 'stat',
    variants: ['stat', 'sist', 'stan', 'stitut'],
    meaning: '站立，建立，状态',
    etymologyHint: '源自拉丁语 stare（站立）'
  },
  {
    key: 'struct',
    variants: ['struct', 'stru'],
    meaning: '建造，结构',
    etymologyHint: '源自拉丁语 struere（建造）'
  },
  {
    key: 'tact',
    variants: ['tact', 'tang', 'tig'],
    meaning: '接触，触碰',
    etymologyHint: '源自拉丁语 tangere（触碰）'
  },
  {
    key: 'tain',
    variants: ['tain', 'ten', 'tin', 'tent'],
    meaning: '握住，保持，容纳',
    etymologyHint: '源自拉丁语 tenere（持有）'
  },
  {
    key: 'temp',
    variants: ['tempor', 'temp'],
    meaning: '时间，时机',
    etymologyHint: '源自拉丁语 tempus（时间）'
  },
  {
    key: 'tend',
    variants: ['tend', 'tens', 'tent'],
    meaning: '伸展，趋向',
    etymologyHint: '源自拉丁语 tendere（伸展）'
  },
  {
    key: 'text',
    variants: ['text'],
    meaning: '编织，文本',
    etymologyHint: '源自拉丁语 texere（编织）'
  },
  {
    key: 'tract',
    variants: ['tract'],
    meaning: '拉，拖，吸引',
    etymologyHint: '源自拉丁语 trahere（拉）'
  },
  {
    key: 'vac',
    variants: ['vac', 'van', 'void'],
    meaning: '空，空虚',
    etymologyHint: '源自拉丁语 vacuus（空的）'
  },
  {
    key: 'val',
    variants: ['val', 'vail'],
    meaning: '价值，强壮',
    etymologyHint: '源自拉丁语 valere（强壮、有价值）'
  },
  {
    key: 'ven',
    variants: ['vent', 'ven'],
    meaning: '来，到达',
    etymologyHint: '源自拉丁语 venire（来）'
  },
  { key: 'ver', variants: ['ver'], meaning: '真实', etymologyHint: '源自拉丁语 verus（真实的）' },
  {
    key: 'vers',
    variants: ['vers', 'vert'],
    meaning: '转，转变',
    etymologyHint: '源自拉丁语 vertere（转动）'
  },
  {
    key: 'vid',
    variants: ['vis', 'vid', 'view'],
    meaning: '看，见',
    etymologyHint: '源自拉丁语 videre（看见）'
  },
  {
    key: 'viv',
    variants: ['viv', 'vit', 'vig'],
    meaning: '生命，活',
    etymologyHint: '源自拉丁语 vivere（活）'
  },
  {
    key: 'voc',
    variants: ['voc', 'vok'],
    meaning: '声音，呼唤',
    etymologyHint: '源自拉丁语 vocare（呼唤）'
  },
  {
    key: 'volv',
    variants: ['volut', 'volv'],
    meaning: '滚，卷，转',
    etymologyHint: '源自拉丁语 volvere（滚动）'
  },
  {
    key: 'act',
    variants: ['act', 'ag'],
    meaning: '做，行动，驱动',
    etymologyHint: '源自拉丁语 agere（做、驱动）'
  },
  {
    key: 'aud',
    variants: ['aud', 'audit'],
    meaning: '听',
    etymologyHint: '源自拉丁语 audire（听）'
  },
  {
    key: 'cap',
    variants: ['capt', 'cept', 'cip', 'cap'],
    meaning: '抓，拿，容纳',
    etymologyHint: '源自拉丁语 capere（抓取）'
  },
  {
    key: 'ced',
    variants: ['ceed', 'cess', 'ced'],
    meaning: '走，让步，前进',
    etymologyHint: '源自拉丁语 cedere（走、让）'
  },
  {
    key: 'cent',
    variants: ['cent'],
    meaning: '百，中心',
    etymologyHint: '源自拉丁语 centum / centrum'
  },
  {
    key: 'chron',
    variants: ['chron'],
    meaning: '时间',
    etymologyHint: '源自希腊语 chronos（时间）'
  },
  {
    key: 'cid',
    variants: ['cid', 'cis'],
    meaning: '切，杀；落下',
    etymologyHint: '源自拉丁语 caedere / cadere'
  },
  {
    key: 'claim',
    variants: ['claim', 'clam'],
    meaning: '喊叫，宣称',
    etymologyHint: '源自拉丁语 clamare（喊叫）'
  },
  {
    key: 'clud',
    variants: ['clud', 'clus', 'clos'],
    meaning: '关闭，包含',
    etymologyHint: '源自拉丁语 claudere（关闭）'
  },
  {
    key: 'cogn',
    variants: ['cogn', 'gnos', 'not'],
    meaning: '知道，认识',
    etymologyHint: '源自拉丁语 cognoscere（认识）'
  },
  {
    key: 'corp',
    variants: ['corp', 'corpor'],
    meaning: '身体，团体',
    etymologyHint: '源自拉丁语 corpus（身体）'
  },
  {
    key: 'cred',
    variants: ['cred'],
    meaning: '相信，信任',
    etymologyHint: '源自拉丁语 credere（相信）'
  },
  {
    key: 'cur',
    variants: ['curr', 'curs', 'cours', 'cur'],
    meaning: '跑，流；关心',
    etymologyHint: '源自拉丁语 currere / cura'
  },
  {
    key: 'cycl',
    variants: ['cycl'],
    meaning: '圆，环，周期',
    etymologyHint: '源自希腊语 kyklos（圆环）'
  },
  {
    key: 'dem',
    variants: ['dem'],
    meaning: '人民，民众',
    etymologyHint: '源自希腊语 demos（人民）'
  },
  {
    key: 'equ',
    variants: ['equ'],
    meaning: '相等，平均',
    etymologyHint: '源自拉丁语 aequus（平等的）'
  },
  {
    key: 'fid',
    variants: ['fid'],
    meaning: '信任，忠实',
    etymologyHint: '源自拉丁语 fides（信任）'
  },
  {
    key: 'fin',
    variants: ['fin'],
    meaning: '结束，界限',
    etymologyHint: '源自拉丁语 finis（终点、边界）'
  },
  {
    key: 'flect',
    variants: ['flect', 'flex'],
    meaning: '弯曲，转向',
    etymologyHint: '源自拉丁语 flectere（弯曲）'
  },
  {
    key: 'flu',
    variants: ['flu', 'flux'],
    meaning: '流动',
    etymologyHint: '源自拉丁语 fluere（流动）'
  },
  {
    key: 'fort',
    variants: ['fort'],
    meaning: '强壮，力量',
    etymologyHint: '源自拉丁语 fortis（强壮的）'
  },
  {
    key: 'frag',
    variants: ['frag', 'fract'],
    meaning: '打破，碎裂',
    etymologyHint: '源自拉丁语 frangere（打破）'
  },
  {
    key: 'gen',
    variants: ['gen', 'gener'],
    meaning: '出生，产生，种类',
    etymologyHint: '源自拉丁语 genus / 希腊语 genos'
  },
  {
    key: 'grad',
    variants: ['gress', 'grad'],
    meaning: '步，走，等级',
    etymologyHint: '源自拉丁语 gradi（行走）'
  },
  {
    key: 'grat',
    variants: ['grat', 'grac'],
    meaning: '感激，令人愉快',
    etymologyHint: '源自拉丁语 gratus（感激的）'
  },
  {
    key: 'grav',
    variants: ['grav'],
    meaning: '重，严肃',
    etymologyHint: '源自拉丁语 gravis（沉重的）'
  },
  {
    key: 'hab',
    variants: ['habit', 'hibit', 'hab'],
    meaning: '拥有，居住，保持',
    etymologyHint: '源自拉丁语 habere（拥有）'
  },
  {
    key: 'her',
    variants: ['her', 'hes'],
    meaning: '黏着，附着',
    etymologyHint: '源自拉丁语 haerere（黏附）'
  },
  {
    key: 'jur',
    variants: ['jur', 'just', 'jud'],
    meaning: '法律，公正，判断',
    etymologyHint: '源自拉丁语 jus（法律）'
  },
  {
    key: 'lab',
    variants: ['labor', 'lab'],
    meaning: '劳动，工作',
    etymologyHint: '源自拉丁语 labor（劳动）'
  },
  {
    key: 'liber',
    variants: ['liber'],
    meaning: '自由',
    etymologyHint: '源自拉丁语 liber（自由的）'
  },
  {
    key: 'liter',
    variants: ['liter'],
    meaning: '文字，字母',
    etymologyHint: '源自拉丁语 littera（字母）'
  },
  {
    key: 'luc',
    variants: ['luc', 'lum', 'lustr'],
    meaning: '光，明亮',
    etymologyHint: '源自拉丁语 lux / lumen（光）'
  },
  {
    key: 'magn',
    variants: ['magn', 'maj', 'max'],
    meaning: '大，宏大',
    etymologyHint: '源自拉丁语 magnus（大的）'
  },
  {
    key: 'medi',
    variants: ['medi', 'mid'],
    meaning: '中间，媒介',
    etymologyHint: '源自拉丁语 medius（中间的）'
  },
  {
    key: 'mem',
    variants: ['memor', 'mem'],
    meaning: '记忆',
    etymologyHint: '源自拉丁语 memor（记住的）'
  },
  {
    key: 'ment',
    variants: ['ment'],
    meaning: '心智，思考',
    etymologyHint: '源自拉丁语 mens（心智）'
  },
  {
    key: 'merg',
    variants: ['merg', 'mers'],
    meaning: '沉，浸入',
    etymologyHint: '源自拉丁语 mergere（浸入）'
  },
  {
    key: 'migr',
    variants: ['migr'],
    meaning: '迁移，移动',
    etymologyHint: '源自拉丁语 migrare（迁移）'
  },
  { key: 'min', variants: ['min'], meaning: '小，少', etymologyHint: '源自拉丁语 minor（更小的）' },
  {
    key: 'mod',
    variants: ['mod'],
    meaning: '方式，尺度，规范',
    etymologyHint: '源自拉丁语 modus（方式、尺度）'
  },
  { key: 'mort', variants: ['mort'], meaning: '死亡', etymologyHint: '源自拉丁语 mors（死亡）' },
  {
    key: 'mut',
    variants: ['mut'],
    meaning: '变化，改变',
    etymologyHint: '源自拉丁语 mutare（改变）'
  },
  {
    key: 'nat',
    variants: ['nat', 'nasc'],
    meaning: '出生，自然',
    etymologyHint: '源自拉丁语 nasci（出生）'
  },
  {
    key: 'nav',
    variants: ['nav', 'naut'],
    meaning: '船，航行',
    etymologyHint: '源自拉丁语 navis（船）'
  },
  {
    key: 'nom',
    variants: ['nomin', 'nom', 'nym'],
    meaning: '名字，命名',
    etymologyHint: '源自拉丁语 nomen / 希腊语 onoma'
  },
  {
    key: 'norm',
    variants: ['norm'],
    meaning: '规范，标准',
    etymologyHint: '源自拉丁语 norma（规范）'
  },
  {
    key: 'nunc',
    variants: ['nounc', 'nunc'],
    meaning: '报告，宣布',
    etymologyHint: '源自拉丁语 nuntiare（宣布）'
  },
  {
    key: 'numer',
    variants: ['numer'],
    meaning: '数字，数量',
    etymologyHint: '源自拉丁语 numerus（数字）'
  },
  {
    key: 'opt',
    variants: ['opt'],
    meaning: '选择；视觉',
    etymologyHint: '源自拉丁语 optare / 希腊语 optos'
  },
  {
    key: 'ord',
    variants: ['ordin', 'ord'],
    meaning: '顺序，秩序',
    etymologyHint: '源自拉丁语 ordo（秩序）'
  },
  {
    key: 'orig',
    variants: ['orig'],
    meaning: '起源，升起',
    etymologyHint: '源自拉丁语 oriri（升起）'
  },
  {
    key: 'part',
    variants: ['part', 'port'],
    meaning: '部分，分开',
    etymologyHint: '源自拉丁语 pars（部分）'
  },
  {
    key: 'phil',
    variants: ['phil'],
    meaning: '爱，喜好',
    etymologyHint: '源自希腊语 philos（爱）'
  },
  {
    key: 'phys',
    variants: ['phys'],
    meaning: '自然，物理，身体',
    etymologyHint: '源自希腊语 physis（自然）'
  },
  {
    key: 'plac',
    variants: ['plac', 'pleas'],
    meaning: '平息，使愉快',
    etymologyHint: '源自拉丁语 placere（取悦）'
  },
  {
    key: 'ple',
    variants: ['plen', 'plet', 'ply', 'ple'],
    meaning: '满，填满',
    etymologyHint: '源自拉丁语 plere（填满）'
  },
  {
    key: 'plic',
    variants: ['plic', 'plex', 'ply'],
    meaning: '折叠，重叠',
    etymologyHint: '源自拉丁语 plicare（折叠）'
  },
  {
    key: 'pol',
    variants: ['polit', 'polis'],
    meaning: '城市，政治，公民',
    etymologyHint: '源自希腊语 polis（城邦）'
  },
  {
    key: 'popul',
    variants: ['popul', 'publ'],
    meaning: '人民，公众',
    etymologyHint: '源自拉丁语 populus（人民）'
  },
  {
    key: 'pot',
    variants: ['pot', 'poss'],
    meaning: '能力，力量',
    etymologyHint: '源自拉丁语 posse（能够）'
  },
  {
    key: 'prim',
    variants: ['prim', 'prin'],
    meaning: '第一，首要',
    etymologyHint: '源自拉丁语 primus（第一）'
  },
  {
    key: 'prob',
    variants: ['prob', 'prov'],
    meaning: '测试，证明',
    etymologyHint: '源自拉丁语 probare（检验）'
  },
  {
    key: 'punct',
    variants: ['punct', 'point'],
    meaning: '点，刺',
    etymologyHint: '源自拉丁语 punctum（点）'
  },
  {
    key: 'put',
    variants: ['put'],
    meaning: '思考，计算',
    etymologyHint: '源自拉丁语 putare（计算、认为）'
  },
  {
    key: 'rat',
    variants: ['rat', 'reas'],
    meaning: '计算，推理，比率',
    etymologyHint: '源自拉丁语 ratio（理性、计算）'
  },
  {
    key: 'rect',
    variants: ['rect', 'reg'],
    meaning: '直，正，统治',
    etymologyHint: '源自拉丁语 regere（引导、使直）'
  },
  {
    key: 'rog',
    variants: ['rog'],
    meaning: '询问，要求',
    etymologyHint: '源自拉丁语 rogare（询问）'
  },
  {
    key: 'sci',
    variants: ['sci'],
    meaning: '知道，科学',
    etymologyHint: '源自拉丁语 scire（知道）'
  },
  {
    key: 'sed',
    variants: ['sed', 'sid', 'sess'],
    meaning: '坐，定居',
    etymologyHint: '源自拉丁语 sedere（坐）'
  },
  {
    key: 'soci',
    variants: ['soci'],
    meaning: '同伴，社会，联合',
    etymologyHint: '源自拉丁语 socius（伙伴）'
  },
  {
    key: 'sol',
    variants: ['sol'],
    meaning: '单独；太阳',
    etymologyHint: '源自拉丁语 solus（独自）/ sol（太阳）'
  },
  { key: 'son', variants: ['son'], meaning: '声音', etymologyHint: '源自拉丁语 sonus（声音）' },
  {
    key: 'spond',
    variants: ['spond', 'spons'],
    meaning: '承诺，回应',
    etymologyHint: '源自拉丁语 spondere（许诺）'
  },
  {
    key: 'strict',
    variants: ['strict', 'string', 'strain'],
    meaning: '拉紧，约束',
    etymologyHint: '源自拉丁语 stringere（拉紧）'
  },
  {
    key: 'sum',
    variants: ['sum', 'sumpt'],
    meaning: '拿取，消耗，总计',
    etymologyHint: '源自拉丁语 sumere（拿取）'
  },
  {
    key: 'techn',
    variants: ['techn'],
    meaning: '技艺，技术',
    etymologyHint: '源自希腊语 techne（技艺）'
  },
  {
    key: 'terr',
    variants: ['terr'],
    meaning: '土地，地球',
    etymologyHint: '源自拉丁语 terra（土地）'
  },
  {
    key: 'test',
    variants: ['test'],
    meaning: '见证，测试',
    etymologyHint: '源自拉丁语 testis（证人）'
  },
  {
    key: 'tort',
    variants: ['tort'],
    meaning: '扭曲，缠绕',
    etymologyHint: '源自拉丁语 torquere（扭转）'
  },
  {
    key: 'trib',
    variants: ['tribut', 'trib'],
    meaning: '给予，分配',
    etymologyHint: '源自拉丁语 tribuere（分配）'
  },
  {
    key: 'turb',
    variants: ['turb'],
    meaning: '搅动，混乱',
    etymologyHint: '源自拉丁语 turbare（扰乱）'
  },
  { key: 'urb', variants: ['urb'], meaning: '城市', etymologyHint: '源自拉丁语 urbs（城市）' },
  {
    key: 'var',
    variants: ['vari', 'var'],
    meaning: '变化，多样',
    etymologyHint: '源自拉丁语 varius（多样的）'
  },
  {
    key: 'vinc',
    variants: ['vinc', 'vict'],
    meaning: '征服，胜利',
    etymologyHint: '源自拉丁语 vincere（战胜）'
  }
]

const SORTED_PREFIXES = [...PREFIXES].sort((a, b) => b.form.length - a.form.length)
const SORTED_SUFFIXES = [...SUFFIXES].sort((a, b) => b.form.length - a.form.length)

const FLAT_ROOTS: Array<{ variant: string; def: RootDef }> = []
for (const def of ROOTS) {
  for (const variant of def.variants) {
    FLAT_ROOTS.push({ variant, def })
  }
}
FLAT_ROOTS.sort((a, b) => b.variant.length - a.variant.length)

const ROOT_BY_KEY = new Map<string, RootDef>(ROOTS.map((r) => [r.key, r]))

function extractShortSummary(primaryMeaning?: string): string | undefined {
  const clean = String(primaryMeaning || '').trim()
  if (!clean) return undefined
  const first = clean
    .replace(/^[a-z]{1,6}\.\s*/i, '')
    .split(/[；;，,（(]/)[0]
    ?.trim()
  return first && first.length <= 16 ? first : undefined
}

function matchPrefix(str: string): AffixDef | null {
  for (const p of SORTED_PREFIXES) {
    if (str.startsWith(p.form) && str.length - p.form.length >= 3) {
      return p
    }
  }
  return null
}

function matchSuffix(str: string): AffixDef | null {
  for (const s of SORTED_SUFFIXES) {
    if (str.endsWith(s.form) && str.length - s.form.length >= 3) {
      return s
    }
  }
  return null
}

function findRootMatch(str: string): { variant: string; def: RootDef } | null {
  for (const r of FLAT_ROOTS) {
    if (str === r.variant) return r
  }
  return null
}

const COMPOUND_PARTS: Record<string, string> = {
  after: '在……之后',
  air: '空气，航空',
  any: '任何',
  arm: '手臂',
  back: '后，背',
  bag: '包，袋',
  ball: '球',
  base: '基础，垒',
  basket: '篮子',
  bath: '洗浴',
  bed: '床',
  birth: '出生',
  black: '黑',
  board: '板',
  book: '书',
  bow: '弓，弧',
  box: '盒，箱',
  break: '打破，休息',
  brush: '刷子',
  butter: '黄油',
  card: '卡片',
  chair: '椅子',
  class: '班级，课堂',
  coat: '外套',
  cup: '杯子',
  day: '天，日',
  door: '门',
  down: '向下',
  end: '末尾，结束',
  ever: '永远，无论',
  every: '每一',
  eye: '眼',
  fast: '快；斋戒',
  fire: '火',
  fly: '飞',
  foot: '脚，足',
  friend: '朋友',
  grand: '宏大，隔代',
  green: '绿',
  ground: '地面',
  hair: '头发',
  hand: '手',
  head: '头，首',
  high: '高',
  home: '家',
  house: '房屋',
  how: '如何，怎样',
  key: '钥匙，键',
  land: '土地',
  light: '光，轻',
  line: '线',
  mail: '邮件',
  man: '人，男子',
  market: '市场',
  mate: '同伴',
  moon: '月亮',
  mother: '母亲',
  news: '新闻',
  night: '夜',
  noon: '正午',
  note: '笔记，便条',
  out: '外，出',
  over: '上方，越过',
  paper: '纸，报纸',
  pass: '通过，通行',
  pen: '笔',
  play: '玩，戏剧',
  police: '警察',
  port: '港口，口岸',
  post: '邮寄，岗位',
  rail: '铁轨',
  rain: '雨',
  room: '房间',
  school: '学校',
  sea: '海',
  shine: '照耀',
  shop: '商店',
  side: '边，侧',
  snow: '雪',
  some: '某些，一些',
  stairs: '楼梯',
  sun: '太阳',
  super: '超级',
  table: '桌子',
  tea: '茶',
  time: '时间',
  tooth: '牙齿',
  town: '城镇',
  under: '在……下',
  up: '向上',
  water: '水',
  way: '路，方式',
  web: '网',
  week: '周，星期',
  where: '哪里',
  woman: '女子',
  work: '工作',
  world: '世界',
  yard: '院子'
}

const COMPOUND_KEYS = Object.keys(COMPOUND_PARTS).sort((a, b) => b.length - a.length)

const HIGH_CONFIDENCE_SUFFIXES = new Set([
  'ability',
  'ibility',
  'ization',
  'isation',
  'ational',
  'logical',
  'graphy',
  'phobia',
  'cracy',
  'metry',
  'meter',
  'scope',
  'graph',
  'ative',
  'ition',
  'ation',
  'ology',
  'logy',
  'ment',
  'ness',
  'tion',
  'sion',
  'ance',
  'ence',
  'able',
  'ible',
  'ious',
  'eous',
  'less',
  'ship',
  'hood',
  'ward',
  'wise',
  'like',
  'ful',
  'ity',
  'ism',
  'ist',
  'ize',
  'ise',
  'ify',
  'ive',
  'ous',
  'ly',
  'er',
  'or'
])

function trySplitCompound(word: string): AiMorphemePart[] | null {
  for (const left of COMPOUND_KEYS) {
    if (!word.startsWith(left) || word.length <= left.length + 2) continue
    const right = word.slice(left.length)
    if (COMPOUND_PARTS[right]) {
      return [
        { text: left, meaning: COMPOUND_PARTS[left], role: 'prefix' },
        { text: right, meaning: COMPOUND_PARTS[right], role: 'root' }
      ]
    }
  }
  return null
}

export function analyzeWordMorphemes(
  rawWord: string,
  primaryMeaning?: string
): MorphemeAnalysis | null {
  const word = String(rawWord || '')
    .trim()
    .toLowerCase()
  if (!/^[a-z]{5,28}$/.test(word)) return null

  const summary = extractShortSummary(primaryMeaning)

  // Strategy 0: Exact common English compound words (e.g. however, upstairs, classroom, passport)
  const compoundParts = trySplitCompound(word)
  if (compoundParts) {
    return {
      parts: compoundParts,
      rootKey: compoundParts[1]?.text,
      rootMeaning: compoundParts[1]?.meaning,
      summary
    }
  }

  // Strategy 1: Root-first exact anchor search (handles prefix? + root + connector? + suffix? + suffix2?)
  for (const entry of FLAT_ROOTS) {
    const idx = word.indexOf(entry.variant)
    if (idx < 0) continue

    const left = word.slice(0, idx)
    const right = word.slice(idx + entry.variant.length)
    if (!left && !right) continue

    // Validate left side: empty or 1-2 known prefixes
    const leftParts: AiMorphemePart[] = []
    if (left) {
      const p1 = SORTED_PREFIXES.find((p) => p.form === left)
      if (p1) {
        leftParts.push({ text: p1.label, meaning: p1.meaning, role: 'prefix' })
      } else {
        // Try two stacked prefixes (e.g. un + pre)
        let matchedTwo = false
        for (const pA of SORTED_PREFIXES) {
          if (!left.startsWith(pA.form)) continue
          const rem = left.slice(pA.form.length)
          const pB = SORTED_PREFIXES.find((p) => p.form === rem)
          if (pB) {
            leftParts.push({ text: pA.label, meaning: pA.meaning, role: 'prefix' })
            leftParts.push({ text: pB.label, meaning: pB.meaning, role: 'prefix' })
            matchedTwo = true
            break
          }
        }
        if (!matchedTwo) continue
      }
    }

    // Validate right side: empty, silent 'e', connector ('o'|'i'|'a'|'e') + suffix(es), or suffix(es)
    const rightParts: AiMorphemePart[] = []
    let rightOk: boolean
    if (!right || right === 'e') {
      rightOk = leftParts.length > 0
    } else {
      const tryParseRight = (rem: string, depth: number): boolean => {
        if (!rem) return true
        if (depth > 2) return false
        // Exact suffix match
        const exactSuf = SORTED_SUFFIXES.find((s) => s.form === rem)
        if (exactSuf) {
          rightParts.push({ text: exactSuf.label, meaning: exactSuf.meaning, role: 'suffix' })
          return true
        }
        // Connecting vowel + suffix (e.g. -o- + -logy, -i- + -fy)
        if (depth === 0 && (rem[0] === 'o' || rem[0] === 'i' || rem[0] === 'a')) {
          const rest = rem.slice(1)
          const sufAfterConn = SORTED_SUFFIXES.find((s) => s.form === rest)
          if (sufAfterConn) {
            rightParts.push({ text: `-${rem[0]}-`, meaning: '连接元音', role: 'connector' })
            rightParts.push({
              text: sufAfterConn.label,
              meaning: sufAfterConn.meaning,
              role: 'suffix'
            })
            return true
          }
        }
        // Peel trailing suffix and recurse (e.g. -ation + -al, -ive + -ly, -abil + -ity)
        for (const suf of SORTED_SUFFIXES) {
          if (rem.endsWith(suf.form) && rem.length > suf.form.length) {
            const before = rem.slice(0, rem.length - suf.form.length)
            const snap = rightParts.length
            if (tryParseRight(before, depth + 1)) {
              rightParts.push({ text: suf.label, meaning: suf.meaning, role: 'suffix' })
              return true
            }
            rightParts.length = snap
          }
        }
        return false
      }
      rightOk = tryParseRight(right, 0)
    }

    if (!rightOk) continue

    const rootLabel =
      leftParts.length === 0 && rightParts.length > 0
        ? `${entry.variant}-`
        : leftParts.length > 0 && rightParts.length === 0
          ? `-${entry.variant}`
          : entry.variant

    const parts: AiMorphemePart[] = [
      ...leftParts,
      { text: rootLabel, meaning: entry.def.meaning, role: 'root' },
      ...rightParts
    ]
    if (parts.length >= 2) {
      return {
        parts,
        rootKey: entry.def.key,
        rootMeaning: entry.def.meaning,
        summary,
        etymologyHint: entry.def.etymologyHint
      }
    }
  }

  // Strategy 2: Clean prefix + base or base + high-confidence suffix (e.g. careful, teacher, wonderful)
  if (word.length >= 6) {
    const pre = matchPrefix(word)
    const afterPre = pre ? word.slice(pre.form.length) : word
    const suf = matchSuffix(afterPre)
    const stem = suf ? afterPre.slice(0, afterPre.length - suf.form.length) : afterPre

    if ((pre || suf) && stem.length >= 3) {
      const knownRoot = findRootMatch(stem)
      const highConfSuf = Boolean(suf && HIGH_CONFIDENCE_SUFFIXES.has(suf.form) && stem.length >= 4)
      const parts: AiMorphemePart[] = []
      if (pre) parts.push({ text: pre.label, meaning: pre.meaning, role: 'prefix' })
      parts.push({
        text: pre && suf ? stem : pre ? `-${stem}` : `${stem}-`,
        meaning: knownRoot ? knownRoot.def.meaning : COMPOUND_PARTS[stem] || '词干',
        role: 'root'
      })
      if (suf) parts.push({ text: suf.label, meaning: suf.meaning, role: 'suffix' })
      if (parts.length >= 2 && (knownRoot || (pre && suf) || highConfSuf)) {
        return {
          parts,
          rootKey: knownRoot?.def.key || (stem.length >= 4 ? stem : undefined),
          rootMeaning: knownRoot?.def.meaning || COMPOUND_PARTS[stem],
          summary,
          etymologyHint: knownRoot?.def.etymologyHint
        }
      }
    }
  }

  return null
}

export function getRootDefinition(rootKey: string): RootDef | null {
  const clean = String(rootKey || '')
    .trim()
    .toLowerCase()
    .replace(/^-+|-+$/g, '')
  if (!clean) return null
  const direct = ROOT_BY_KEY.get(clean)
  if (direct) return direct
  const byVariant = FLAT_ROOTS.find((r) => r.variant === clean)
  return byVariant?.def || null
}

export function findRootRelatedWords(
  rootToken: string,
  currentWord: string,
  bookWords: WordItem[],
  limit = 12
): RootRelatedEntry[] {
  const cleanToken = String(rootToken || '')
    .trim()
    .toLowerCase()
    .replace(/^-+|-+$/g, '')
  if (cleanToken.length < 3) return []

  const def = getRootDefinition(cleanToken)
  const variants = def ? def.variants : [cleanToken]
  const curLow = currentWord.trim().toLowerCase()

  const out: RootRelatedEntry[] = []
  const seen = new Set<string>([curLow])

  for (const item of bookWords) {
    const low = item.w.trim().toLowerCase()
    if (!low || seen.has(low) || !/^[a-z-]+$/.test(low)) continue
    if (!variants.some((v) => v.length >= 3 && low.includes(v))) continue
    seen.add(low)
    const firstSense = item.senses?.[0]
    out.push({
      word: item.w,
      pos: firstSense?.p || '',
      meaning: firstSense?.i || '',
      wordId: item.id
    })
    if (out.length >= limit) break
  }

  return out
}
