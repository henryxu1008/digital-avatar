// Qwen Audio 3.1 Flash system voices, per Alibaba Cloud's official voice list.
// https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list
export type VoiceOption={id:string;name:string;description:string;beijingOnly?:boolean};
const qwenFlashVoices:VoiceOption[]=[
  {
    "name": "龙安欢",
    "id": "longanhuan_v3.1",
    "description": "女声 · 多语种与方言",
    "beijingOnly": false
  },
  {
    "name": "龙安灵心",
    "id": "longanlingxin_v3.1",
    "description": "女声 · 多语种与方言",
    "beijingOnly": false
  },
  {
    "name": "龙安风悦",
    "id": "longanfengyue_v3.1",
    "description": "女声 · 多语种与方言",
    "beijingOnly": false
  },
  {
    "name": "许南川",
    "id": "xunanchuan_v3.1",
    "description": "男声 · 多语种与方言",
    "beijingOnly": false
  },
  {
    "name": "于小云",
    "id": "yuxiaoyun_v3.1",
    "description": "女声 · 元气、亲切、自然",
    "beijingOnly": true
  },
  {
    "name": "乔小娇",
    "id": "qiaoxiaojiao_v3.1",
    "description": "女声 · 俏丽、可爱",
    "beijingOnly": true
  },
  {
    "name": "夏小晨",
    "id": "xiaxiaochen_v3.1",
    "description": "女声 · 元气、明亮",
    "beijingOnly": true
  },
  {
    "name": "安明远",
    "id": "anmingyuan_v3.1",
    "description": "男声 · 清亮、自然",
    "beijingOnly": true
  },
  {
    "name": "温怀清",
    "id": "wenhuaiqing_v3.1",
    "description": "女声 · 清亮、柔和",
    "beijingOnly": true
  },
  {
    "name": "安小岚",
    "id": "anxiaolan_v3.1",
    "description": "女声 · 清甜、纯净",
    "beijingOnly": true
  },
  {
    "name": "谢舒柔",
    "id": "xieshurou_v3.1",
    "description": "女声 · 柔和、自然、知性",
    "beijingOnly": true
  },
  {
    "name": "白清岚",
    "id": "baiqinglan_v3.1",
    "description": "女声 · 明亮、清纯",
    "beijingOnly": true
  },
  {
    "name": "许玉远",
    "id": "xuyuyuan_v3.1",
    "description": "女声 · 知性、成熟、质感",
    "beijingOnly": true
  },
  {
    "name": "安若柔",
    "id": "anruorou_v3.1",
    "description": "女声 · 气声、知性",
    "beijingOnly": true
  },
  {
    "name": "闻怀之",
    "id": "wenhuaizhi_v3.1",
    "description": "女声 · 稳重、成熟",
    "beijingOnly": true
  },
  {
    "name": "萧行之",
    "id": "xiaoxingzhi_v3.1",
    "description": "女声 · 端庄、贵气",
    "beijingOnly": true
  },
  {
    "name": "顾云舒",
    "id": "guyunshu_v3.1",
    "description": "女声 · 成熟、稳重",
    "beijingOnly": true
  },
  {
    "name": "霍拙石",
    "id": "huozhuoshi_v3.1",
    "description": "男声 · 清亮",
    "beijingOnly": true
  },
  {
    "name": "叶清禾",
    "id": "yeqinghe_v3.1",
    "description": "女声 · 亲切、温柔",
    "beijingOnly": true
  },
  {
    "name": "云欢欢",
    "id": "yunhuanhuan_v3.1",
    "description": "女声 · 高亢、热情",
    "beijingOnly": true
  },
  {
    "name": "徐小俏",
    "id": "xuxiaoqiao_v3.1",
    "description": "女声 · 自然、俏皮",
    "beijingOnly": true
  },
  {
    "name": "白安然",
    "id": "baianran_v3.1",
    "description": "女声 · 低沉、浑厚、气声",
    "beijingOnly": true
  },
  {
    "name": "许言初",
    "id": "xuyanchu_v3.1",
    "description": "女声 · 沉稳、磁性",
    "beijingOnly": true
  },
  {
    "name": "叶知晴",
    "id": "yezhiqing_v3.1",
    "description": "女声 · 轻快、自然",
    "beijingOnly": true
  },
  {
    "name": "安迪",
    "id": "andi_v3.1",
    "description": "男声 · ABC口音",
    "beijingOnly": true
  },
  {
    "name": "安语晴",
    "id": "anyuqing_v3.1",
    "description": "女声 · 甜妹",
    "beijingOnly": true
  },
  {
    "name": "林小灵",
    "id": "linxiaoling_v3.1",
    "description": "女声 · 甜妹",
    "beijingOnly": true
  },
  {
    "name": "龙菲菲",
    "id": "longfeifei_v3.1",
    "description": "女声 · 甜妹",
    "beijingOnly": true
  },
  {
    "name": "龙婧",
    "id": "longjing_v3.1",
    "description": "女声 · 质感、沉稳",
    "beijingOnly": true
  },
  {
    "name": "龙嫱",
    "id": "longqiang_v3.1",
    "description": "女声 · 浪漫、风情",
    "beijingOnly": true
  },
  {
    "name": "龙颜",
    "id": "longyan_v3.1",
    "description": "女声 · 温暖、自然、亲切",
    "beijingOnly": true
  },
  {
    "name": "龙小白",
    "id": "longxiaobai_v3.1",
    "description": "女声 · 磁性、质感",
    "beijingOnly": true
  },
  {
    "name": "龙悦",
    "id": "longyue_v3.1",
    "description": "女声 · 温暖、磁性",
    "beijingOnly": true
  },
  {
    "name": "龙橙",
    "id": "longcheng_v3.1",
    "description": "男声 · 智慧、磁性",
    "beijingOnly": true
  },
  {
    "name": "龙老铁",
    "id": "longlaotie_v3.1",
    "description": "男声 · 东北、直率",
    "beijingOnly": true
  },
  {
    "name": "龙邵",
    "id": "longshao_v3.1",
    "description": "男声 · 积极、元气",
    "beijingOnly": true
  },
  {
    "name": "龙书",
    "id": "longshu_v3.1",
    "description": "男声 · 沉稳、磁性",
    "beijingOnly": true
  },
  {
    "name": "龙泽",
    "id": "longze_v3.1",
    "description": "男声 · 温暖、元气、自然",
    "beijingOnly": true
  },
  {
    "name": "龙浩",
    "id": "longhao_v3.1",
    "description": "男声 · 多情、忧郁",
    "beijingOnly": true
  },
  {
    "name": "龙津",
    "id": "longjin_v3.1",
    "description": "男声 · 优雅、温润",
    "beijingOnly": true
  },
  {
    "name": "龙楠",
    "id": "longnan_v3.1",
    "description": "男声 · 睿智",
    "beijingOnly": true
  },
  {
    "name": "龙硕",
    "id": "longshuo_v3.1",
    "description": "男声 · 博才、干练",
    "beijingOnly": true
  },
  {
    "name": "龙天",
    "id": "longtian_v3.1",
    "description": "男声 · 磁性、理智",
    "beijingOnly": true
  },
  {
    "name": "龙小诚",
    "id": "longxiaocheng_v3.1",
    "description": "男声 · 磁性、低音",
    "beijingOnly": true
  },
  {
    "name": "Bella",
    "id": "loongbella_v3.1",
    "description": "女声 · 干练、磁性、知性",
    "beijingOnly": true
  },
  {
    "name": "Emily",
    "id": "Emily_v3.1",
    "description": "女声 · 英式女声",
    "beijingOnly": true
  },
  {
    "name": "Luna",
    "id": "Luna_v3.1",
    "description": "女声 · 英式女声",
    "beijingOnly": true
  },
  {
    "name": "Eric",
    "id": "Eric_v3.1",
    "description": "男声 · 英式男声",
    "beijingOnly": true
  },
  {
    "name": "Luca",
    "id": "Luca_v3.1",
    "description": "男声 · 英式男声",
    "beijingOnly": true
  },
  {
    "name": "Abby",
    "id": "Abby_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Annie",
    "id": "Annie_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Ava",
    "id": "Ava_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Beth",
    "id": "Beth_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Betty",
    "id": "Betty_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Cally",
    "id": "Cally_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Cindy",
    "id": "Cindy_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Donna",
    "id": "Donna_v3.1",
    "description": "女声 · 美式女声",
    "beijingOnly": true
  },
  {
    "name": "Andy",
    "id": "Andy_v3.1",
    "description": "男声 · 美式男声",
    "beijingOnly": true
  },
  {
    "name": "Brian",
    "id": "Brian_v3.1",
    "description": "男声 · 美式男声",
    "beijingOnly": true
  },
  {
    "name": "David",
    "id": "David_v3.1",
    "description": "男声 · 美式男声",
    "beijingOnly": true
  },
  {
    "name": "龙安元妃",
    "id": "longanyuanfei_v3.1",
    "description": "女声 · 高傲妃子音",
    "beijingOnly": true
  },
  {
    "name": "龙杰力豆",
    "id": "longjielidou_v3.1",
    "description": "男声 · 天真男童音",
    "beijingOnly": true
  },
  {
    "name": "龙安灵希",
    "id": "longanlingxi_v3.1",
    "description": "女声 · 可爱甜美音",
    "beijingOnly": true
  },
  {
    "name": "龙火火",
    "id": "longhuohuo_v3.1",
    "description": "男声 · 顽皮少年音",
    "beijingOnly": true
  },
  {
    "name": "龙应桃",
    "id": "longyingtao_v3.1",
    "description": "女声 · 温柔淡定女",
    "beijingOnly": true
  },
  {
    "name": "龙安雅",
    "id": "longanya_v3.1",
    "description": "女声 · 高雅气质女",
    "beijingOnly": true
  },
  {
    "name": "龙婉",
    "id": "longwan_v3.1",
    "description": "女声 · 细腻柔声女",
    "beijingOnly": true
  },
  {
    "name": "龙星",
    "id": "longxing_v3.1",
    "description": "女声 · 温婉邻家女",
    "beijingOnly": true
  },
  {
    "name": "龙华",
    "id": "longhua_v3.1",
    "description": "女声 · 元气甜美女",
    "beijingOnly": true
  },
  {
    "name": "龙寒",
    "id": "longhan_v3.1",
    "description": "男声 · 温暖痴情男",
    "beijingOnly": true
  },
  {
    "name": "龙安智",
    "id": "longanzhi_v3.1",
    "description": "男声 · 睿智轻熟男",
    "beijingOnly": true
  },
  {
    "name": "龙哲",
    "id": "longzhe_v3.1",
    "description": "男声 · 呆板大暖男",
    "beijingOnly": true
  },
  {
    "name": "龙安洋",
    "id": "longanyang_v3.1",
    "description": "男声 · 阳光大男孩",
    "beijingOnly": true
  },
  {
    "name": "李白",
    "id": "libai_v3.1",
    "description": "男声 · 古代诗仙男",
    "beijingOnly": true
  },
  {
    "name": "龙铃",
    "id": "longling_v3.1",
    "description": "女声 · 稚气呆板女",
    "beijingOnly": true
  },
  {
    "name": "龙牛牛",
    "id": "longniuniu_v3.1",
    "description": "男声 · 阳光男童声",
    "beijingOnly": true
  },
  {
    "name": "龙闪闪",
    "id": "longshanshan_v3.1",
    "description": "男声 · 戏剧化童声",
    "beijingOnly": true
  },
  {
    "name": "龙泡泡",
    "id": "longpaopao_v3.1",
    "description": "女声 · 飞天泡泡音",
    "beijingOnly": true
  },
  {
    "name": "loongstella",
    "id": "loongstella_v3.1",
    "description": "女声 · 飒爽利落女",
    "beijingOnly": true
  },
  {
    "name": "龙媛",
    "id": "longyuan_v3.1",
    "description": "女声 · 温暖治愈女",
    "beijingOnly": true
  },
  {
    "name": "龙妙",
    "id": "longmiao_v3.1",
    "description": "女声 · 抑扬顿挫女",
    "beijingOnly": true
  },
  {
    "name": "龙三叔",
    "id": "longsanshu_v3.1",
    "description": "男声 · 沉稳质感男",
    "beijingOnly": true
  },
  {
    "name": "龙安莉",
    "id": "longanli_v3.1",
    "description": "女声 · 利落从容女",
    "beijingOnly": true
  },
  {
    "name": "龙安温",
    "id": "longanwen_v3.1",
    "description": "女声 · 优雅知性女",
    "beijingOnly": true
  },
  {
    "name": "龙安朗",
    "id": "longanlang_v3.1",
    "description": "男声 · 清爽利落男",
    "beijingOnly": true
  },
  {
    "name": "龙小夏",
    "id": "longxiaoxia_v3.1",
    "description": "女声 · 沉稳权威女",
    "beijingOnly": true
  },
  {
    "name": "龙安冲",
    "id": "longanchong_v3.1",
    "description": "男声 · 激情推销男",
    "beijingOnly": true
  }
];
export function modelVoiceOptions(name:string,provider:string):VoiceOption[]{
 if(name==='qwen-audio-3.1-tts-flash'&&/百炼|dashscope|alibaba/i.test(provider))
  return qwenFlashVoices.filter(v=>!v.beijingOnly||/北京|beijing/i.test(provider));
 if(/^(tts-1|tts-1-hd)$/.test(name)&&/openai/i.test(provider))
  return ['alloy','echo','fable','onyx','nova','shimmer'].map(id=>({id,name:id,description:'OpenAI 内置音色'}));
 return [];
}

