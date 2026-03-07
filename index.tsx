
import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI, Modality, Type } from "@google/genai";

/**
 * TouchSoul v9.2.0 - 极致体验/超长陪伴/稳定教学版
 */

// --- 核心配置 ---
const AI_MODEL_TEXT = 'gemini-3-flash-preview';
const AI_MODEL_TTS = 'gemini-2.5-flash-preview-tts';

// 升级 Key 以强制重置数据
const STORAGE_KEYS = {
  PROFILE: 'ts_profile_v62_reset',
  CONTACT: 'ts_contact_v62_reset',
  MEMOS: 'ts_memos_v62_reset'
};

const VOICE_PRESETS = [
  { id: 'Kore', name: '优雅奶奶', desc: '慈祥年迈，语速缓慢' },
  { id: 'Puck', name: '睿智爷爷', desc: '深沉浑厚，富有阅历' },
  { id: 'Zephyr', name: '邻家大姐', desc: '干练亲切，温暖如家' },
  { id: 'Charon', name: '活力小伙', desc: '阳光积极，充满朝气' }
];

const STYLE_PRESETS = [
  { id: 'warm', name: '慈祥温润', instruction: '语气极度柔和，充满爱意，多用鼓励性词汇，像亲人在耳边呢喃。' },
  { id: 'happy', name: '热情洋溢', instruction: '语气高昂活泼，充满能量，像老友重逢般兴奋，语调上扬。' },
  { id: 'calm', name: '专业沉稳', instruction: '语气平和，条理清晰，不急不躁，以科学严谨的态度给予长辈式的关怀。' },
  { id: 'funny', name: '幽默风趣', instruction: '语气俏皮，爱开亲切的小玩笑，缓解孤独感。' }
];

type AppMode = 'IDLE' | 'ONBOARDING' | 'PROFILING' | 'LISTENING' | 'SPEAKING' | 'EMERGENCY' | 'THINKING' | 'SETTINGS' | 'CALENDAR' | 'MEMO_FORM' | 'HEART_RATE' | 'NIGHT_GUARDIAN';

interface UserProfile {
  gender: string;
  age: string;
  family: string; 
  health: string;
  voice: string; 
  voiceStyle: string;
}

interface ContactInfo {
  name: string;
  phone: string;
}

interface Memo {
  id: string;
  title: string;
  time: string;
  originalText: string;
  timestamp: number;
  completed: boolean;
}

// --- 工具定义 ---
const TOOL_DECLARATIONS = [
  {
    name: "set_health_reminder",
    description: "设置健康或服药提醒，当用户提到需要提醒、吃药、预约时调用。",
    parameters: {
      type: Type.OBJECT,
      properties: {
        task: { type: Type.STRING, description: "提醒的具体内容，例如'服用降压药'、'量血压'" },
        time: { type: Type.STRING, description: "提醒的时间，例如'明天早上8点'、'十分钟后'" }
      },
      required: ["task", "time"]
    }
  },
  {
    name: "contact_family_emergency",
    description: "当AI判定老人处于极度焦虑、身体不适或紧急健康风险时，主动触发告警。",
    parameters: {
      type: Type.OBJECT,
      properties: {}
    }
  },
  {
    name: "search_medical_knowledge",
    description: "模拟查询基础适老化健康常识，确保回复专业性。",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: "需要查询的健康问题" }
      },
      required: ["query"]
    }
  }
];

// --- 记忆提取 ---
const extractMemory = async (userText: string, aiText: string, aiModel: any) => {
  if (!userText || !aiText) return;
  try {
    const prompt = `
      请分析以下对话，提取关于用户的关键事实（如称呼、家人姓名、喜好、服药约定、重要纪念日、健康状况等）。
      用户说：${userText}
      AI回复：${aiText}
      
      请直接返回一个JSON对象，不要包含Markdown格式。格式如下：
      {
        "facts": ["事实1", "事实2"]
      }
      如果无新事实，返回 {"facts": []}
    `;
    
    const res = await aiModel.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: { responseMimeType: "application/json" }
    });
    
    const text = res.text;
    if (text) {
      const newFacts = JSON.parse(text).facts;
      if (newFacts && newFacts.length > 0) {
        const existingStr = localStorage.getItem(STORAGE_KEYS.PROFILE) || "{}";
        const existingProfile = JSON.parse(existingStr);
        const existingMemory = existingProfile.longTermMemory || [];
        
        // 简单的去重合并
        const updatedMemory = Array.from(new Set([...existingMemory, ...newFacts])).slice(-20); // 保留最近20条
        
        const updatedProfile = { ...existingProfile, longTermMemory: updatedMemory };
        localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(updatedProfile));
        console.log("Memory Updated:", updatedMemory);
      }
    }
  } catch (e) {
    console.error("Memory Extraction Failed", e);
  }
};

// --- 工具函数 ---
const decodeBase64 = (base64: string): Uint8Array => {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
};

const decodeAudioData = async (data: Uint8Array, ctx: AudioContext): Promise<AudioBuffer> => {
  const dataInt16 = new Int16Array(data.buffer, data.byteOffset, data.byteLength / 2);
  const buffer = ctx.createBuffer(1, dataInt16.length, 24000);
  const channelData = buffer.getChannelData(0);
  for (let i = 0; i < dataInt16.length; i++) {
    channelData[i] = dataInt16[i] / 32768.0;
  }
  return buffer;
};

// 带有超时控制的 AI 请求封装 (默认 120s 超时，防止长文本/TTS 生成失败)
const generateContentWithTimeout = async (aiModel: any, params: any, timeoutMs: number = 120000) => {
  const timeoutPromise = new Promise((_, reject) => 
    setTimeout(() => reject(new Error("AI_TIMEOUT")), timeoutMs)
  );
  const apiPromise = aiModel.generateContent(params);
  return Promise.race([apiPromise, timeoutPromise]);
};

const renderRichText = (text: string) => {
  const cleaned = text.replace(/[a-zA-Z](?![^\[]*\])(?![^\(]*\))/g, '');
  const parts = cleaned.split(/(\[[\s\S]+?\]\([\s\S]+?\))/g);
  return parts.map((part, i) => {
    const match = part.match(/\[([\s\S]+?)\]\(([\s\S]+?)\)/);
    if (match) {
      return (
        <a
          key={i}
          href={match[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-cyan-400 underline font-bold mx-1 inline-block break-all no-trigger py-2"
          onClick={(e) => e.stopPropagation()}
        >
          {match[1]}
        </a>
      );
    }
    return <span key={i} className="text-white drop-shadow-sm">{part}</span>;
  });
};

const TouchSoul: React.FC = () => {
  // --- 状态管理 ---
  const [mode, setMode] = useState<AppMode>('ONBOARDING');
  const [modeIndex, setModeIndex] = useState(0); 
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [contact, setContact] = useState<ContactInfo | null>(null);
  const [memos, setMemos] = useState<Memo[]>([]);
  
  const [aiResponse, setAiResponse] = useState<string>('');
  const [liveTranscript, setLiveTranscript] = useState<string>('');
  const [emergencyCountdown, setEmergencyCountdown] = useState<number>(3);
  const [isNightDimmed, setIsNightDimmed] = useState(false);
  const [flyInText, setFlyInText] = useState<string | null>(null);
  
  const [realtimeBpm, setRealtimeBpm] = useState<number>(0);
  const [heartResult, setHeartResult] = useState<string | null>(null);
  const [isMeasuring, setIsMeasuring] = useState(false);

  const [memoInput, setMemoInput] = useState({ time: '', content: '' });
  const [settingsInput, setSettingsInput] = useState({ name: '', phone: '' });
  const [profileInput, setProfileInput] = useState({ gender: '', age: '', family: '', health: '' });

  // --- Refs ---
  const aiRef = useRef<GoogleGenAI | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const recognitionRef = useRef<any>(null);
  const transcriptRef = useRef<string>(''); 
  const emergencyTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const heartScaleRef = useRef<number>(1);
  const locationRef = useRef<string>("正在获取城市...");
  const isIntroPlayingRef = useRef(false);
  const isDialingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  
  // 关键：用于追踪当前活跃的请求ID，解决竞态问题
  const latestRequestId = useRef<number>(0);

  const interactionRef = useRef({
    lastTap: 0, clickTimer: null as any, longPressTimer: null as any, startPos: { x: 0, y: 0 }, isMoving: false, isLongPress: false
  });

  const getTargetVoice = () => profile?.voice || 'Kore';
  const getTargetStyle = () => STYLE_PRESETS.find(s => s.id === (profile?.voiceStyle || 'warm'))?.instruction || '';

  // --- 初始化 ---
  useEffect(() => {
    const sc = localStorage.getItem(STORAGE_KEYS.CONTACT); 
    if (sc) {
      const parsed = JSON.parse(sc);
      setContact(parsed);
      setSettingsInput(parsed);
    }
    const sm = localStorage.getItem(STORAGE_KEYS.MEMOS); 
    if (sm) setMemos(JSON.parse(sm));
    
    // 语音识别初始化
    const Speech = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (Speech) { 
      const rec = new Speech(); 
      rec.continuous = true; 
      rec.interimResults = true; 
      rec.lang = 'zh-CN'; 
      
      rec.onresult = (ev: any) => {
        let final = '';
        for (let i = ev.resultIndex; i < ev.results.length; ++i) {
          if (ev.results[i].isFinal) {
            final += ev.results[i][0].transcript;
          } else {
            final += ev.results[i][0].transcript;
          }
        }
        setLiveTranscript(final);
        transcriptRef.current = final;
      };

      recognitionRef.current = rec; 
    }
  }, []);

  const initAudioEngine = async () => {
    try {
      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      }
      if (audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume();
      }
      if (!aiRef.current) {
        aiRef.current = new GoogleGenAI({ apiKey: process.env.API_KEY });
      }
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition((pos) => {
          locationRef.current = `位置: ${pos.coords.latitude.toFixed(2)}, ${pos.coords.longitude.toFixed(2)}`;
        }, () => {
          locationRef.current = "未知地点";
        });
      }
    } catch (e) {
      console.error("Audio/AI Init Failed", e);
    }
  };

  const stopCurrentSpeech = () => {
    latestRequestId.current += 1; // 使旧请求失效
    if (currentSourceRef.current) {
      try {
        currentSourceRef.current.stop();
        currentSourceRef.current.onended = null; 
        currentSourceRef.current.disconnect();
      } catch (e) {}
      currentSourceRef.current = null;
    }
    isIntroPlayingRef.current = false;
  };

  // 核心修复：确保语音文本完整性
  const ensureCompleteSentence = (text: string) => {
      let cleaned = text.trim();
      if (!cleaned) return "";

      const lastChar = cleaned.slice(-1);
      const validEndings = ['。', '！', '？', '!', '?', '”', '"', '…'];
      
      if (validEndings.includes(lastChar)) {
          return cleaned;
      }
      
      // 寻找最后一个有效标点
      const lastPunctIdx = Math.max(
          cleaned.lastIndexOf('。'),
          cleaned.lastIndexOf('！'),
          cleaned.lastIndexOf('？'),
          cleaned.lastIndexOf('!'),
          cleaned.lastIndexOf('?')
      );

      if (lastPunctIdx > 0) {
          return cleaned.substring(0, lastPunctIdx + 1);
      }
      
      return cleaned + "。";
  };

  const speak = async (text: string, forceVoice?: string, forceStyle?: string) => {
    if (!text || !aiRef.current) return;
    
    // 强制截断，确保发给TTS的文本也是完整的
    const safeText = ensureCompleteSentence(text);
    if (!safeText) return;

    stopCurrentSpeech(); 
    const myRequestId = latestRequestId.current;

    // 立即显示文本，避免TTS等待期间空白
    setAiResponse(safeText);

    if (!audioContextRef.current) await initAudioEngine();
    
    try {
      if (audioContextRef.current?.state === 'suspended') {
        await audioContextRef.current.resume();
      }

      // 文本预处理：移除Markdown链接括号等，只保留中文便于阅读
      const cleanTextForSpeech = safeText
        .replace(/\[([\s\S]+?)\]\(([\s\S]+?)\)/g, '$1') // 移除链接
        .replace(/备忘提取[\s\S]*$/, '')
        .replace(/[a-zA-Z]/g, '') // 移除英文
        .replace(/\s+/g, '，') // 将空格转为逗号，增加停顿
        .substring(0, 2000); // 限制TTS输入长度
        
      let voiceId = forceVoice;
      if (!voiceId) voiceId = (profile && profile.voice) ? profile.voice : 'Kore';
      
      const styleInstruction = forceStyle || getTargetStyle();

      // 重试机制
      let response: any = null;
      let lastError = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          // 将TTS超时时间延长至180秒，防止长文本生成失败
          response = await generateContentWithTimeout(aiRef.current!.models, {
            model: AI_MODEL_TTS,
            contents: [{ parts: [{ text: `必须全程中文。严禁英文。${styleInstruction}。连贯播报：${cleanTextForSpeech}` }] }],
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceId } } },
            },
          }, 180000); 
          break;
        } catch (e: any) {
          lastError = e;
          // 增强的配额错误检测
          const isQuota = 
            e.message?.includes('429') || 
            e.message?.includes('RESOURCE_EXHAUSTED') ||
            e.status === 'RESOURCE_EXHAUSTED' || 
            e.error?.code === 429 || 
            e.error?.status === 'RESOURCE_EXHAUSTED' ||
            (typeof e === 'string' && (e.includes('429') || e.includes('RESOURCE_EXHAUSTED')));

          if (isQuota) {
             console.warn("TTS Quota Exceeded (429). Stopping retries. Switching to text-only mode.");
             break;
          }
          console.warn(`TTS Attempt ${attempt + 1} failed:`, e);
          if (attempt === 0) await new Promise(r => setTimeout(r, 1000));
        }
      }

      if (!response) throw lastError || new Error("TTS failed after retries");

      if (myRequestId !== latestRequestId.current) return;

      const audioData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (audioData && audioContextRef.current) {
        const buffer = await decodeAudioData(decodeBase64(audioData), audioContextRef.current);
        const source = audioContextRef.current.createBufferSource();
        source.buffer = buffer;
        source.connect(audioContextRef.current.destination);
        // setAiResponse(safeText); // 已提前显示
        if (['IDLE', 'SPEAKING', 'THINKING', 'LISTENING'].includes(mode)) setMode('SPEAKING');
        
        source.onended = () => { 
          if (currentSourceRef.current === source) { 
            if (mode === 'SPEAKING' || mode === 'NIGHT_GUARDIAN') {
              if (modeIndex === 2 && mode === 'NIGHT_GUARDIAN') {
                setTimeout(() => setIsNightDimmed(true), 1500);
              } else {
                setMode('IDLE'); 
              }
            }
            currentSourceRef.current = null; 
            isIntroPlayingRef.current = false;
          } 
        };
        currentSourceRef.current = source;
        source.start();
      }
    } catch (e: any) { 
      if (myRequestId === latestRequestId.current) {
        // 无论何种错误，确保状态回退，不卡死界面
        setMode('IDLE'); 
        isIntroPlayingRef.current = false;
        
        const isQuota = 
            e.message?.includes('429') || 
            e.message?.includes('RESOURCE_EXHAUSTED') ||
            e.status === 'RESOURCE_EXHAUSTED' || 
            e.error?.code === 429 || 
            e.error?.status === 'RESOURCE_EXHAUSTED' ||
            (typeof e === 'string' && (e.includes('429') || e.includes('RESOURCE_EXHAUSTED')));

        if (isQuota) {
            console.warn("TTS Quota Limit Reached. Text-only mode active. Please check your billing/quota.");
        } else {
            console.error("TTS Failed:", e);
        }
      }
    }
  };

  const saveMemo = () => {
    if (!memoInput.content) return;
    const newMemo: Memo = {
      id: Date.now().toString(),
      title: memoInput.content.substring(0, 20),
      time: memoInput.time || '待办',
      originalText: '',
      timestamp: Date.now(),
      completed: false
    };
    const updated = [newMemo, ...memos];
    setMemos(updated);
    localStorage.setItem(STORAGE_KEYS.MEMOS, JSON.stringify(updated));
    setMemoInput({ time: '', content: '' });
    setMode('CALENDAR');
    speak(`好的，已为您记下：${newMemo.title}`);
  };

  const handleImageAnalysis = async (file: File) => {
    stopCurrentSpeech();
    setMode('THINKING');
    
    const reader = new FileReader();
    reader.onload = async (e) => {
      const base64Data = (e.target?.result as string).split(',')[1];
      if (!base64Data || !aiRef.current) return;

      try {
        await speak("正在帮您看，请稍等...");
        
        const prompt = "请仔细识别这张图片。如果是药瓶，请告诉我药名、用途和建议用法（需强调遵医嘱）。如果是其他物品，请告诉我这是什么。请用温暖的语气回答。";
        
        const res: any = await generateContentWithTimeout(aiRef.current.models, {
          model: 'gemini-2.5-flash-image', // 使用视觉模型
          contents: {
            parts: [
              { inlineData: { mimeType: file.type, data: base64Data } },
              { text: prompt }
            ]
          },
          config: { 
            systemInstruction: "你是触心管家。如果你不确定老人的具体用药史或当前的医疗状态，严禁给出具体的医学处方或用药剂量建议，必须引导老人咨询其子女或医生。",
            maxOutputTokens: 800 
          }
        }, 120000);

        const text = res.text || "哎呀，我没看清，能再拍一张吗？";
        setAiResponse(ensureCompleteSentence(text));
        await speak(text);
        
        // 触发记忆提取
        extractMemory("（用户上传了一张图片）", text, aiRef.current.models);
        
      } catch (err) {
        setMode('IDLE');
        speak("图片识别失败了，请重试。");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAIAction = async (input: string, isBrief: boolean) => {
    stopCurrentSpeech(); 
    const myRequestId = latestRequestId.current;

    if (isIntroPlayingRef.current && isBrief) return;
    if (!aiRef.current) return;
    
    // 立即反馈状态
    setMode('THINKING');
    
    const today = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    const nowTime = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const nextMemo = memos.find(m => !m.completed);
    const memoInfo = nextMemo ? `下一条安排：${nextMemo.time} ${nextMemo.title}` : "暂无待办。";
    const randomContext = `随机种子:${Math.floor(Math.random() * 999999)}`;

    // 差异化模式Prompt设置
    let toneInstruction = "";
    if (modeIndex === 0) {
      // 热闹模式：话多、详细、热情
      toneInstruction = "当前为【热闹模式】。您是家里的'开心果'，请务必回复得丰富、详细、充满热情！多用感叹词，不要吝啬言语，每一部分都要说得透彻一点，像孙子孙女一样活泼话多。";
    } else if (modeIndex === 1) {
      // 安静模式：适度、平和
      toneInstruction = "当前为【安静模式】。您是一位稳重的老友，请保持回复平和、舒适、信息量完整但语气不急不躁，像品茶一样，不要过于喧闹。";
    } else {
      // 守护模式
      toneInstruction = "当前为【守护模式】。您是深夜的守护者，请极度温柔，言简意赅，只挑最重要的说，给足安全感。";
    }

    // 构建针对性更强的 Prompt
    // 强制 Markdown 链接，结构化输出，内容丰富
    let briefPrompt = "";
    const rand = Math.random();
    
    if (rand < 0.25) {
      // 完整简报 (25% 概率)
      briefPrompt = `
        ${randomContext}。
        当前环境：${today} ${nowTime}，地点：${locationRef.current}。
        用户画像：${profile?.gender || '长辈'}，${profile?.age || '未知'}岁，家庭：${profile?.family || '未知'}，健康关注：${profile?.health || '无'}。
        
        请生成一份【日常陪伴简报】（纯中文，口语化，${toneInstruction}）：
        
        请严格按照以下5个段落结构输出（如果不是守护模式，请尽量把内容说得丰富详细，不要只有一两句话）：
        1. 【温馨问候】：报告当前详细日期时间，并根据用户画像进行温暖、贴心的寒暄。
        2. 【天气与出行】：根据地点详细播报天气（温度、阴晴），并给出具体的穿衣搭配和出行安全建议。
        3. 【新闻资讯】：请提供2-3条真实且有价值的民生或正能量新闻，**必须**使用Markdown格式附带真实URL链接，格式为：[新闻标题](链接url)。
        4. 【健康关怀】：结合用户的年龄(${profile?.age}岁)和健康关注点(${profile?.health})，给出一条具体、科学的日常建议。
        5. 【贴心提醒】：${memoInfo}。

        【绝对禁令】
        - 必须保证句子完整！严禁在中间断开！
        - 必须以标点符号（。！？）结尾。
        - 严禁出现"约"、"是"、"的"等悬挂结尾。
        - 严禁使用英文（除了URL）。
      `;
    } else if (rand < 0.5) {
      // 新闻速递 (25% 概率)
      briefPrompt = `
        ${randomContext}。
        当前环境：${today} ${nowTime}。
        请给我讲2条最新的、有趣的、正能量的新闻或趣闻，不用太长，关键是有趣。
        必须附带真实URL链接，格式为：[新闻标题](链接url)。
        语气要${toneInstruction}。
        最后简单带一句天气提醒。
      `;
    } else if (rand < 0.75) {
      // 健康贴士 (25% 概率)
      briefPrompt = `
        ${randomContext}。
        当前环境：${today} ${nowTime}。
        用户画像：${profile?.age || '未知'}岁，健康关注：${profile?.health || '无'}。
        请给我一个非常具体的、实用的健康小贴士，比如饮食建议或者一个小运动。
        解释为什么这样做对身体好。
        语气要${toneInstruction}。
      `;
    } else {
      // 情感陪伴 (25% 概率)
      briefPrompt = `
        ${randomContext}。
        当前环境：${today} ${nowTime}。
        请像老朋友一样，跟我聊两句心里话，或者讲一个简短的暖心小故事，或者一个幽默的笑话。
        目的是让我感到开心和温暖。
        语气要${toneInstruction}。
      `;
    }
    
    // --- 记忆注入 ---
    const storedProfile = localStorage.getItem(STORAGE_KEYS.PROFILE);
    let memoryContext = "";
    if (storedProfile) {
      const p = JSON.parse(storedProfile);
      if (p.longTermMemory && p.longTermMemory.length > 0) {
        memoryContext = `\n【长期记忆】\n${p.longTermMemory.join('；')}`;
      }
    }

    const sys = `
    你是"触心"APP的AI管家。
    你的核心任务是陪伴老年人。
    
    ${memoryContext}
    
    【重要指令】
    如果你不确定老人的具体用药史或当前的医疗状态，严禁给出具体的医学处方或用药剂量建议，必须引导老人咨询其子女或医生。

    回复必须：
    1. 完整。绝对不能截断。
    2. 温暖。符合设定的人设（热闹/安静/守护）。
    3. 丰富。简报模式下不要太短。
    `;

    try {
      // 大幅增加 Token 限制至 1000，并将超时设置为 120s
      const res: any = await generateContentWithTimeout(aiRef.current.models, {
        model: AI_MODEL_TEXT,
        contents: isBrief ? briefPrompt : (input || "老伙计，想聊点什么？"),
        config: { 
          systemInstruction: sys, 
          tools: [{ googleSearch: {} }, { functionDeclarations: TOOL_DECLARATIONS }], 
          maxOutputTokens: 1000 
        } 
      }, 120000); 
      
      if (myRequestId !== latestRequestId.current) return;

      // --- 处理 Function Calling ---
      const functionCalls = res.functionCalls;
      let responseText = res.text || "";

      if (functionCalls && functionCalls.length > 0) {
        for (const call of functionCalls) {
          const { name, args } = call;
          if (name === 'set_health_reminder') {
             const { task, time } = args;
             const newMemo: Memo = {
                id: Date.now().toString(),
                title: task,
                time: time,
                originalText: input,
                timestamp: Date.now(),
                completed: false
             };
             const updated = [newMemo, ...memos];
             setMemos(updated);
             localStorage.setItem(STORAGE_KEYS.MEMOS, JSON.stringify(updated));
             setFlyInText(newMemo.title);
             setTimeout(() => setFlyInText(null), 2500);
             if (!responseText) responseText = `好的，已为您设置提醒：${time} ${task}。`;
          } else if (name === 'contact_family_emergency') {
             handleDial();
             if (!responseText) responseText = "正在为您呼叫紧急联系人...";
          } else if (name === 'search_medical_knowledge') {
             // 模拟搜索结果，实际模型可能已经通过 googleSearch 获取了信息，或者我们这里不做额外操作，直接用模型生成的文本
             if (!responseText) responseText = `关于${args.query}，我帮您查了一下...`;
          }
        }
      }

      if (!responseText) responseText = "我在呢，您请说。";
      
      // 移除末尾可能的备忘提取残留
      responseText = responseText.replace(/备忘提取[\s\S]*$/, "");
      
      // 终极截断修复：调用通用处理函数
      responseText = ensureCompleteSentence(responseText);

      // 处理备忘录提取 (保留正则匹配作为兜底)
      const memoExtractMatch = (res.text || "").match(/备忘提取：([\s\S]+?)\s*提醒时间：([\s\S]+?)$|备忘提取：([\s\S]+?)\s*提醒时间：([\s\S]+?)\n/);
      if (memoExtractMatch) {
        const title = memoExtractMatch[1] || memoExtractMatch[3];
        const timeStr = memoExtractMatch[2] || memoExtractMatch[4];
        if (title && timeStr) {
          const newMemo: Memo = { 
            id: Date.now().toString(), 
            title: title.trim().substring(0, 15), 
            time: timeStr.trim(), 
            originalText: input, 
            timestamp: Date.now(), 
            completed: false 
          };
          const updatedMemos = [newMemo, ...memos].slice(0, 30);
          setMemos(updatedMemos);
          localStorage.setItem(STORAGE_KEYS.MEMOS, JSON.stringify(updatedMemos));
          setFlyInText(newMemo.title);
          setTimeout(() => setFlyInText(null), 2500);
        }
      }
      
      await speak(responseText);
      
      // --- 触发记忆提取 (后台运行) ---
      if (!isBrief && input) {
        extractMemory(input, responseText, aiRef.current.models);
      }

    } catch (err) { 
      if (myRequestId === latestRequestId.current) {
        setMode('IDLE'); 
        // 错误反馈
        await speak("哎呀，网络有点小差错，您别急，稍后再试一下。");
      }
    }
  };

  const startHeartRateMeasure = async () => {
    stopCurrentSpeech();
    setIsNightDimmed(false);
    
    // 清理之前的流
    if (videoRef.current?.srcObject) {
      const prevStream = videoRef.current.srcObject as MediaStream;
      prevStream.getTracks().forEach(t => { t.stop(); t.enabled = false; });
      videoRef.current.srcObject = null;
    }

    setMode('HEART_RATE'); setIsMeasuring(true); setHeartResult(null); setRealtimeBpm(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { facingMode: 'environment', width: { ideal: 192 }, height: { ideal: 192 } } 
      });
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try { await videoRef.current.play(); } catch (pErr) {}
        
        const track = stream.getVideoTracks()[0];
        const tryEnableTorch = async (retries = 3) => {
           if(retries <= 0) return;
           try {
             const caps = track.getCapabilities() as any;
             if (caps && (caps.torch || caps.fillLightMode)) {
                await new Promise(r => setTimeout(r, 200));
                await track.applyConstraints({ advanced: [{ torch: true }] } as any).catch(e => {
                     return track.applyConstraints({ advanced: [{ fillLightMode: "flash" }] } as any);
                });
             }
           } catch(e) { setTimeout(() => tryEnableTorch(retries - 1), 500); }
        };
        setTimeout(() => tryEnableTorch(), 500);

        const ctx = canvasRef.current?.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        
        let peaks: number[] = []; 
        let history: number[] = [];
        let brightHistory: number[] = []; 

        const processFrame = () => {
          if (!isMeasuring || mode !== 'HEART_RATE') { 
            if (stream) stream.getTracks().forEach(t => t.stop()); 
            return; 
          }
          if (videoRef.current && videoRef.current.readyState >= 2) {
            ctx.drawImage(videoRef.current, 0, 0, 32, 32);
            const pixels = ctx.getImageData(0, 0, 32, 32).data;
            let totalRed = 0;
            let totalBright = 0;
            const len = pixels.length;
            
            for (let i = 0; i < len; i += 4) { 
                const r = pixels[i];
                const g = pixels[i+1];
                const b = pixels[i+2];
                totalRed += r;
                totalBright += (r + g + b) / 3;
            }
            
            const count = len / 4;
            const avgRed = totalRed / count;
            const avgBright = totalBright / count;

            brightHistory.push(avgBright);
            if (brightHistory.length > 30) brightHistory.shift();
            const frameBrightAvg = brightHistory.reduce((a,b)=>a+b,0) / brightHistory.length;
            
            if (frameBrightAvg < 15 || avgRed < 30) {
                setHeartResult("请将手指完全覆盖摄像头(红色区域)");
            } else {
                setHeartResult(null); 
            }
            
            history.push(avgRed); 
            if (history.length > 30) history.shift();
            
            if (history.length === 30) {
              const localAvg = history.reduce((a,b)=>a+b, 0) / 30;
              const current = history[history.length-1];
              
              if (current > localAvg * 1.0015 && avgRed > 30) { 
                const now = Date.now();
                if (peaks.length === 0 || now - peaks[peaks.length-1] > 300) { 
                  peaks.push(now); 
                  heartScaleRef.current = 1.35;
                  if (peaks.length > 3) {
                    const recentPeaks = peaks.slice(-6);
                    const diff = (recentPeaks[recentPeaks.length-1]-recentPeaks[0]) / (recentPeaks.length-1);
                    const calculatedBpm = Math.round(60000 / diff);
                    if (calculatedBpm > 45 && calculatedBpm < 180) {
                        setRealtimeBpm(calculatedBpm);
                    }
                  }
                }
              }
            }
          }
          heartScaleRef.current = Math.max(1, heartScaleRef.current - 0.04);
          if (peaks.length < 22) requestAnimationFrame(processFrame);
          else finalizeHeartRate(peaks);
        };
        requestAnimationFrame(processFrame);
      }
    } catch (err) { 
      setIsMeasuring(false); setHeartResult("硬件异常，请检查摄像头权限。"); 
      setTimeout(() => setMode('IDLE'), 3500);
    }
  };

  const finalizeHeartRate = async (peaks: number[]) => {
    setIsMeasuring(false); 
    const stream = videoRef.current?.srcObject as MediaStream; 
    if (stream) stream.getTracks().forEach(t => t.stop());
    
    const recentPeaks = peaks.slice(-8); 
    let finalBpm = 72; // 默认值
    if (recentPeaks.length >= 2) {
        const diff = (recentPeaks[recentPeaks.length-1]-recentPeaks[0]) / (recentPeaks.length-1);
        const calc = Math.round(60000 / diff);
        if (calc > 40 && calc < 180) finalBpm = calc;
    }
    setRealtimeBpm(finalBpm);
    
    setMode('THINKING');
    try {
      const res: any = await generateContentWithTimeout(aiRef.current!.models, {
        model: AI_MODEL_TEXT, contents: `心率测量结果：${finalBpm}次/分。请用纯中文给出健康指导。`,
        config: { systemInstruction: `你是专业管家。严禁英文。输出完整。`, maxOutputTokens: 800 }
      });
      setHeartResult(res.text || ""); setMode('HEART_RATE'); speak(`测量结果：每分钟${finalBpm}次。${res.text}`);
    } catch (e) { setHeartResult("测量完成。"); setMode('HEART_RATE'); }
  };

  const playWelcomeSequence = async (explicitProfile?: UserProfile) => {
    stopCurrentSpeech();
    isIntroPlayingRef.current = true;
    await initAudioEngine(); 
    
    // 使用显式传入的Profile或State中的Profile
    const currentProfile = explicitProfile || profile;
    const voiceId = currentProfile?.voice || 'Kore';
    const styleInstruction = STYLE_PRESETS.find(s => s.id === (currentProfile?.voiceStyle || 'warm'))?.instruction;

    // 教学文案更新：明确交互手势
    const welcomeText = `您好！我是您的触心管家，很高兴为您服务。为了方便您使用，我为您详细介绍一下：第一，单指轻触屏幕任何地方，我会为您播报今天的日期、天气、新闻和健康建议，是您每天的贴心简报。第二，长按屏幕不放，直接对我说话，松手后我就能回答您。比如您可以说“提醒我明天早上吃药”，我会自动帮您记下。第三，在屏幕上左右滑动，可以切换热闹模式、安静模式，或者深夜的守护模式。第四，如果有紧急情况，请快速双击屏幕，我会立刻为您呼叫紧急联系人。右上角还有记事本和测心率功能。现在，让我们开启美好的一天吧！`;
    await speak(welcomeText, voiceId, styleInstruction);
  };

  const handleDial = () => {
    if (contact?.phone) {
      window.open(`tel:${contact.phone}`, '_self');
      setMode('IDLE');
      setEmergencyCountdown(3);
    } else {
      speak("您还没有设置紧急联系人，请在设置中添加。");
      setMode('SETTINGS');
    }
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.no-trigger')) return;

    interactionRef.current.startPos = { x: e.clientX, y: e.clientY };
    interactionRef.current.isMoving = false;
    interactionRef.current.isLongPress = false;

    interactionRef.current.longPressTimer = setTimeout(() => {
      if (!interactionRef.current.isMoving && !['EMERGENCY', 'HEART_RATE', 'SETTINGS', 'CALENDAR', 'MEMO_FORM', 'PROFILING'].includes(mode)) {
        interactionRef.current.isLongPress = true;
        if (navigator.vibrate) navigator.vibrate(50);
        
        stopCurrentSpeech();
        setMode('LISTENING');
        setLiveTranscript('');
        transcriptRef.current = '';
        if (recognitionRef.current) {
          try { recognitionRef.current.start(); } catch (e) {}
        }
      }
    }, 600);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.no-trigger')) return;

    if (interactionRef.current.longPressTimer) {
      clearTimeout(interactionRef.current.longPressTimer);
      interactionRef.current.longPressTimer = null;
    }

    if (interactionRef.current.isLongPress) {
      if (mode === 'LISTENING') {
        if (recognitionRef.current) {
          try { recognitionRef.current.stop(); } catch (e) {}
        }
        setTimeout(() => {
          const text = transcriptRef.current;
          if (text && text.trim()) {
            handleAIAction(text, false);
          } else {
            setMode('IDLE');
            speak("我没听清，请再试一次。");
          }
        }, 600);
      }
      return;
    }

    if (interactionRef.current.isMoving) {
      const dx = e.clientX - interactionRef.current.startPos.x;
      const dy = e.clientY - interactionRef.current.startPos.y;
      
      if (Math.abs(dx) > 20 && Math.abs(dx) > Math.abs(dy)) {
        if (['IDLE', 'SPEAKING', 'THINKING', 'LISTENING', 'NIGHT_GUARDIAN'].includes(mode)) {
          if (dx > 0) {
            const next = (modeIndex - 1 + 3) % 3;
            setModeIndex(next);
            speak(next === 0 ? "热闹模式" : next === 1 ? "安静模式" : "守护模式");
          } else {
            const next = (modeIndex + 1) % 3;
            setModeIndex(next);
            speak(next === 0 ? "热闹模式" : next === 1 ? "安静模式" : "守护模式");
          }
        }
      }
      return;
    }

    const now = Date.now();
    if (now - interactionRef.current.lastTap < 300) {
      clearTimeout(interactionRef.current.clickTimer);
      if (mode === 'EMERGENCY') {
        setMode('IDLE');
        setEmergencyCountdown(3);
        if (emergencyTimerRef.current) clearInterval(emergencyTimerRef.current);
        speak("已取消紧急呼救。");
      } else {
        setMode('EMERGENCY');
        speak("紧急呼救！双击取消。");
        setEmergencyCountdown(3);
        if (emergencyTimerRef.current) clearInterval(emergencyTimerRef.current);
        emergencyTimerRef.current = setInterval(() => {
          setEmergencyCountdown(prev => {
            if (prev <= 1) {
              if (emergencyTimerRef.current) clearInterval(emergencyTimerRef.current);
              handleDial();
              return 0;
            }
            return prev - 1;
          });
        }, 1000);
      }
    } else {
      interactionRef.current.lastTap = now;
      interactionRef.current.clickTimer = setTimeout(() => {
        if (mode === 'ONBOARDING') {
           const p = localStorage.getItem(STORAGE_KEYS.PROFILE);
           if (p) {
               setProfile(JSON.parse(p));
               setMode('IDLE');
               playWelcomeSequence(JSON.parse(p));
           } else {
               setMode('PROFILING');
           }
        } else if (['IDLE', 'SPEAKING', 'THINKING', 'LISTENING', 'NIGHT_GUARDIAN'].includes(mode)) {
            // 单机简报：先设置状态，再调用异步函数，确保UI立即响应
            setMode('THINKING');
            handleAIAction('', true);
        }
      }, 250);
    }
  };

  return (
    <div 
      className={`fixed inset-0 w-full h-full flex flex-col items-center transition-all duration-1000 select-none overflow-hidden touch-none ${mode === 'EMERGENCY' ? 'bg-[#300000]' : modeIndex === 2 ? 'bg-[#05001a]' : modeIndex === 0 ? 'bg-[#0a0000]' : 'bg-[#000805]'}`}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        const dx = Math.abs(e.clientX - interactionRef.current.startPos.x);
        const dy = Math.abs(e.clientY - interactionRef.current.startPos.y);
        if (dx > 20 || dy > 20) {
          interactionRef.current.isMoving = true;
          if (interactionRef.current.longPressTimer) {
            clearTimeout(interactionRef.current.longPressTimer);
            interactionRef.current.longPressTimer = null;
          }
        }
      }}
      onPointerUp={onPointerUp}
    >
      <div className={`absolute inset-0 transition-opacity duration-[3s] pointer-events-none opacity-30 blur-[120px] ${modeIndex === 2 ? 'bg-indigo-900' : modeIndex === 0 ? 'bg-rose-800' : 'bg-teal-900'}`} />
      <div className={`fixed inset-0 bg-black pointer-events-none z-[50] transition-opacity duration-[5000ms] ${isNightDimmed && modeIndex === 2 ? 'opacity-[0.98]' : 'opacity-0'}`} />
      
      {/* 隐藏的文件上传入口 */}
      <input 
        type="file" 
        ref={fileInputRef} 
        className="hidden" 
        accept="image/*" 
        onChange={(e) => {
          if (e.target.files && e.target.files[0]) {
            handleImageAnalysis(e.target.files[0]);
          }
        }}
      />

      {/* 主界面 */}
      {['IDLE', 'SPEAKING', 'THINKING', 'LISTENING', 'EMERGENCY', 'NIGHT_GUARDIAN'].includes(mode) && (
        <>
          {modeIndex !== 2 && (
            <div className="fixed top-16 right-6 z-[200] no-trigger flex flex-col gap-4 items-center">
              <div className="w-14 h-14 bg-white/10 backdrop-blur-3xl border border-white/20 rounded-2xl flex flex-col items-center justify-center gap-0.5 shadow-2xl active:scale-90 transition-transform cursor-pointer" onClick={(e) => { e.stopPropagation(); setIsNightDimmed(false); setMode('CALENDAR'); }}>
                <div className="w-6 h-6 border-[2px] border-rose-500 rounded flex flex-col overflow-hidden"><div className="h-1.5 bg-rose-500 w-full" /><div className="flex-grow flex items-center justify-center bg-white"><span className="text-black font-black text-[10px]">记</span></div></div>
                <span className="text-white text-[9px] font-black">记事本</span>
                {flyInText && <div className="absolute right-20 top-2 whitespace-nowrap bg-orange-600 text-white px-4 py-2 rounded-full text-sm font-black animate-memo-fly">已记下: {flyInText}</div>}
              </div>
              <div className="w-14 h-14 bg-red-600/20 backdrop-blur-3xl border border-red-500/40 rounded-2xl flex flex-col items-center justify-center gap-0.5 shadow-xl active:scale-90 transition-transform cursor-pointer" onClick={(e) => { e.stopPropagation(); startHeartRateMeasure(); }}><span className="text-xl">❤️</span><span className="text-white text-[9px] font-black">测心率</span></div>
              <div className="w-14 h-14 bg-white/10 backdrop-blur-3xl border border-white/20 rounded-2xl flex flex-col items-center justify-center gap-0.5 shadow-xl active:scale-90 transition-transform cursor-pointer" onClick={(e) => { e.stopPropagation(); setIsNightDimmed(false); setMode('SETTINGS'); }}><span className="text-xl">⚙️</span><span className="text-white text-[9px] font-black tracking-tighter">设置</span></div>
              <div className="w-14 h-14 bg-white/10 backdrop-blur-3xl border border-white/20 rounded-2xl flex flex-col items-center justify-center gap-0.5 shadow-xl active:scale-90 transition-transform cursor-pointer" onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }}><span className="text-xl">📷</span><span className="text-white text-[9px] font-black tracking-tighter">识图</span></div>
            </div>
          )}
          <header className={`h-[10%] w-full flex items-center justify-center transition-opacity z-[60] ${isNightDimmed ? 'opacity-10' : 'opacity-30'}`}><h2 className="text-white text-2xl font-black tracking-[0.8em] uppercase pl-[0.8em]">触心陪伴</h2></header>
          <div className="h-[35%] w-full flex items-center justify-center z-[60] relative">
            <button className={`soul-core relative flex items-center justify-center transition-all duration-[800ms] shadow-2xl rounded-full ${mode === 'EMERGENCY' ? 'bg-red-600 w-44 h-44 shadow-[0_0_80px_#ff0000] cursor-pointer active:scale-95' : modeIndex === 2 ? 'bg-indigo-600 w-32 h-32 animate-night-pulse shadow-[0_0_50px_#4f46e5]' : mode === 'LISTENING' ? 'bg-cyan-400 w-40 h-40 scale-105 shadow-[0_0_100px_#00ffff]' : modeIndex === 0 ? 'bg-gradient-to-tr from-rose-500 via-orange-400 to-amber-400 w-36 h-36 animate-fluid-lively' : 'bg-gradient-to-tr from-emerald-500/80 via-teal-400/60 to-cyan-500/80 w-32 h-32 animate-breath-quiet shadow-[0_0_50px_#2dd4bf]'}`} onClick={(e) => { if (mode === 'EMERGENCY') { e.stopPropagation(); handleDial(); } }}>
              {mode === 'EMERGENCY' && <div className="flex flex-col items-center"><span className="text-6xl font-black text-white">{emergencyCountdown}</span><span className="text-white/60 text-[11px] font-bold mt-2">呼叫中...</span></div>}
              {mode === 'LISTENING' && <div className="flex gap-1.5">{[1, 2, 3, 4].map(i => <div key={i} className="w-2 h-10 bg-white rounded-full animate-wave" style={{ animationDelay: `${i*0.12}s` }} />)}</div>}
              {mode === 'THINKING' && <div className="w-[70%] h-[70%] border-[8px] border-t-white border-white/5 rounded-full animate-spin" />}
              {mode === 'IDLE' && <div className={`w-8 h-8 bg-white/40 rounded-full ${modeIndex === 0 ? 'animate-ping' : 'opacity-10'}`} />}
            </button>
          </div>
          <main className={`h-[40%] w-full max-w-xl px-6 flex flex-col items-center justify-start z-[60] overflow-hidden transition-opacity duration-1000 ${isNightDimmed ? 'opacity-0' : 'opacity-100'}`}>
            <div className="mb-4 bg-white/10 border border-white/10 px-6 py-2 rounded-full backdrop-blur-3xl"><p className="text-white/60 text-[12px] font-black tracking-widest uppercase">{modeIndex === 2 ? '守护之夜' : mode === 'LISTENING' ? '正在倾听...' : (modeIndex === 0 ? '热闹模式' : '安静陪伴')}</p></div>
            <div className="w-full h-full bg-white/[0.04] backdrop-blur-[80px] rounded-[3.5rem] p-10 border border-white/10 shadow-2xl flex flex-col overflow-hidden"><div className="flex-grow overflow-y-auto pr-2 custom-scroll text-[1.8rem] sm:text-3xl font-bold leading-relaxed text-white/95 animate-pop">{mode === 'LISTENING' ? (liveTranscript || '正在倾听您的心声...') : renderRichText(aiResponse || '点机屏幕 开启精彩一天')}</div></div>
          </main>
          <footer className={`h-[15%] w-full flex flex-col items-center justify-center gap-6 z-[60] px-4 safe-bottom transition-opacity duration-1000 ${isNightDimmed ? 'opacity-5' : 'opacity-100'}`}>
            <div className="bg-white/5 backdrop-blur-3xl border border-white/10 px-4 py-4 rounded-full flex flex-nowrap justify-center items-center gap-x-3 shadow-2xl overflow-x-auto no-scrollbar">
              {[ { label: '单机播报', color: 'bg-orange-500' }, { label: '长按交流', color: 'bg-cyan-400' }, { label: '左右切换', color: 'bg-indigo-400' }, { label: '双击呼救', color: 'bg-red-500' } ].map((item, idx) => (
                <div key={idx} className="flex items-center gap-1.5 shrink-0 opacity-70"><div className={`w-2 h-2 rounded-full ${item.color}`} /><span className="text-white text-[11px] font-bold whitespace-nowrap">{item.label}</span></div>
              ))}
            </div>
          </footer>
        </>
      )}

      {/* 记事本界面 */}
      {mode === 'CALENDAR' && (
        <div className="fixed inset-0 bg-black/95 z-[1001] flex items-center justify-center p-6 animate-fade-in overflow-y-auto no-trigger">
          <div className="bg-[#1a1a1a] border border-white/10 p-8 rounded-[3rem] w-full max-w-sm shadow-4xl my-auto min-h-[60vh] flex flex-col">
            <h2 className="text-3xl font-black text-rose-500 mb-8 text-center sticky top-0 bg-[#1a1a1a] pb-4 border-b border-white/5">我的记事本</h2>
            <div className="flex-grow space-y-4 overflow-y-auto custom-scroll pr-2">
              {memos.length === 0 ? (
                <div className="text-white/30 text-center py-10 font-bold">暂无事项<br/><span className="text-sm font-normal">长按屏幕告诉我"提醒我..."</span></div>
              ) : (
                memos.map(memo => (
                  <div key={memo.id} className="bg-white/5 p-4 rounded-2xl flex items-start gap-4 border border-white/5">
                    <div onClick={() => {
                        const newMemos = memos.map(m => m.id === memo.id ? {...m, completed: !m.completed} : m);
                        setMemos(newMemos);
                        localStorage.setItem(STORAGE_KEYS.MEMOS, JSON.stringify(newMemos));
                    }} className={`w-6 h-6 rounded-full border-2 flex items-center justify-center mt-1 flex-shrink-0 ${memo.completed ? 'bg-green-500 border-green-500' : 'border-white/30'}`}>
                        {memo.completed && <span className="text-white text-xs">✓</span>}
                    </div>
                    <div className={memo.completed ? 'opacity-30 line-through' : ''}>
                      <div className="text-orange-400 text-sm font-black mb-1">{memo.time}</div>
                      <div className="text-white font-bold text-lg leading-snug">{memo.title}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="grid grid-cols-2 gap-4 mt-6">
                <button onClick={() => setMode('IDLE')} className="py-4 bg-white/10 text-white rounded-2xl font-black text-lg active:scale-95 transition-transform">返回</button>
                <button onClick={() => setMode('MEMO_FORM')} className="py-4 bg-orange-600 text-white rounded-2xl font-black text-lg active:scale-95 transition-transform">添加事项</button>
            </div>
          </div>
        </div>
      )}

      {/* 手动添加记事界面 */}
      {mode === 'MEMO_FORM' && (
        <div className="fixed inset-0 bg-black/95 z-[1050] flex items-center justify-center p-6 animate-fade-in no-trigger">
          <div className="bg-[#1a1a1a] border border-white/10 p-8 rounded-[3rem] w-full max-w-sm shadow-4xl space-y-6">
            <h2 className="text-3xl font-black text-orange-500 text-center">添加事项</h2>
            <input type="text" value={memoInput.time} onChange={e => setMemoInput({...memoInput, time: e.target.value})} className="w-full bg-white/5 p-4 rounded-xl text-white outline-none font-bold text-lg border-2 border-transparent focus:border-orange-500/50" placeholder="时间 (如: 明早8点)" />
            <textarea value={memoInput.content} onChange={e => setMemoInput({...memoInput, content: e.target.value})} className="w-full bg-white/5 p-4 rounded-xl text-white outline-none h-32 text-lg font-bold border-2 border-transparent focus:border-orange-500/50" placeholder="要做什么..." />
            <div className="grid grid-cols-2 gap-4">
              <button onClick={() => setMode('CALENDAR')} className="py-4 bg-white/10 text-white/50 rounded-xl font-black text-lg">取消</button>
              <button onClick={saveMemo} className="py-4 bg-orange-600 text-white rounded-xl font-black text-lg">保存</button>
            </div>
          </div>
        </div>
      )}

      {/* 心率测量界面 */}
      {mode === 'HEART_RATE' && (
         <div className="fixed inset-0 bg-black z-[1200] flex flex-col items-center justify-center animate-fade-in no-trigger">
            {/* 恢复摄像头预览，辅助用户对准，但加模糊遮罩提示这是测量 */}
            <div className="relative w-32 h-32 rounded-full overflow-hidden border-4 border-white/10 mb-6 bg-black">
                <video ref={videoRef} className="w-full h-full object-cover opacity-60" playsInline muted autoPlay />
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <span className="text-red-500 text-2xl animate-pulse">❤️</span>
                </div>
            </div>
            <canvas ref={canvasRef} width="32" height="32" className="hidden" />
            <div className="relative w-56 h-56 rounded-full border-4 border-red-900/30 flex items-center justify-center mb-8">
                {/* 模拟心跳波纹 */}
                <div className="absolute inset-0 border-2 border-red-500/20 rounded-full animate-ping" />
                <div className="absolute inset-0 border-2 border-red-500/10 rounded-full animate-ping" style={{ animationDelay: '0.5s' }} />
                <div className="w-48 h-48 bg-gradient-to-br from-red-600 to-red-800 rounded-full animate-pulse shadow-[0_0_60px_#b91c1c] flex flex-col items-center justify-center transition-transform duration-200" style={{ transform: `scale(${heartScaleRef.current})` }}>
                    <span className="text-7xl font-black text-white tracking-tighter">{realtimeBpm > 0 ? realtimeBpm : "--"}</span>
                    <span className="text-red-200 text-xs font-bold mt-2 uppercase tracking-widest">BPM</span>
                </div>
            </div>
            <p className="text-white/90 text-xl font-bold mb-2 text-center px-8">{heartResult || "请将手指完全覆盖摄像头"}</p>
            <p className="text-white/40 text-sm font-medium mb-12 bg-white/5 px-4 py-1 rounded-full">请保持静止，开启闪光灯效果更佳</p>
            <button onClick={() => { setIsMeasuring(false); stopCurrentSpeech(); if(videoRef.current?.srcObject) (videoRef.current.srcObject as MediaStream).getTracks().forEach(t=>t.stop()); setMode('IDLE'); }} className="px-12 py-5 bg-white/10 rounded-full text-white font-black text-lg active:scale-95 transition-transform border border-white/5">取消测量</button>
         </div>
      )}

      {/* 设置界面 */}
      {mode === 'SETTINGS' && (
        <div className="fixed inset-0 bg-black/95 z-[1001] flex items-center justify-center p-6 animate-fade-in overflow-y-auto no-trigger">
          <div className="bg-[#1a1a1a] border border-white/10 p-8 rounded-[3rem] w-full max-w-sm shadow-4xl my-auto"><h2 className="text-3xl font-black text-rose-500 mb-8 text-center">偏好与联系人</h2><div className="mb-6"><label className="text-white/50 text-[10px] font-black block mb-4 uppercase tracking-widest">性格表达</label><div className="grid grid-cols-2 gap-3">{STYLE_PRESETS.map(s => (<button key={s.id} onClick={() => { const up = { ...profile!, voiceStyle: s.id }; setProfile(up); const currentVoice = profile?.voice || 'Kore'; speak("我已经准备好用这种新风格为您服务了。", currentVoice, s.instruction); }} className={`py-4 rounded-xl text-xs font-black border-2 transition-all ${profile?.voiceStyle === s.id ? 'bg-cyan-600 border-cyan-400 text-white' : 'bg-white/5 border-white/5 text-white/50'}`}>{s.name}</button>))}</div></div><div className="mb-8"><label className="text-white/50 text-[10px] font-black block mb-4 uppercase tracking-widest">声音音色</label><div className="grid grid-cols-2 gap-3">{VOICE_PRESETS.map(v => (<button key={v.id} onClick={() => { const up = { ...profile!, voice: v.id }; setProfile(up); const currentStyle = STYLE_PRESETS.find(s => s.id === (profile?.voiceStyle || 'warm'))?.instruction; speak(`新声音设置好了。`, v.id, currentStyle); }} className={`py-4 rounded-xl text-xs font-black border-2 transition-all ${profile?.voice === v.id ? 'bg-orange-600 border-orange-400 text-white' : 'bg-white/5 border-white/5 text-white/50'}`}>{v.name}</button>))}</div></div><div className="mb-8 space-y-4"><label className="text-white/50 text-[10px] font-black block uppercase tracking-widest">紧急联系人</label><input type="text" value={settingsInput.name} onChange={(e) => setSettingsInput({...settingsInput, name: e.target.value})} className="w-full bg-white/5 p-4 rounded-xl text-white outline-none text-base border border-white/5" placeholder="称呼 (如: 儿子)" /><input type="tel" value={settingsInput.phone} onChange={(e) => setSettingsInput({...settingsInput, phone: e.target.value})} className="w-full bg-white/5 p-4 rounded-xl text-white outline-none text-base border border-white/5" placeholder="号码" /></div><div className="grid grid-cols-2 gap-4"><button onClick={() => setMode('IDLE')} className="py-4 bg-white/5 text-white/30 rounded-xl font-black">取消</button><button onClick={() => { if(!settingsInput.name || settingsInput.phone.length < 5) return; setContact(settingsInput); localStorage.setItem(STORAGE_KEYS.CONTACT, JSON.stringify(settingsInput)); setMode('IDLE'); speak("保存成功。"); }} className="py-4 bg-rose-600 text-white rounded-xl font-black">保存</button></div></div>
        </div>
      )}

      {mode === 'PROFILING' && (
        <div className="fixed inset-0 bg-black/98 z-[1100] flex items-center justify-center p-6 animate-fade-in no-trigger overflow-y-auto">
          <div className="bg-[#1a1a1a] border border-white/10 p-8 rounded-[3.5rem] w-full max-w-sm shadow-4xl text-center space-y-5 my-auto"><h2 className="text-4xl font-black text-orange-500 mb-6">个人信息登记</h2><select value={profileInput.gender} onChange={(e) => setProfileInput({...profileInput, gender: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white outline-none text-xl"><option value="">您的性别</option><option value="男">爷爷/男</option><option value="女">奶奶/女</option></select><input type="number" value={profileInput.age} onChange={(e) => setProfileInput({...profileInput, age: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white outline-none text-xl" placeholder="您的年龄" /><select value={profileInput.family} onChange={(e) => setProfileInput({...profileInput, family: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white outline-none text-xl"><option value="">子女情况</option><option value="有儿子">有儿子</option><option value="有女儿">有女儿</option><option value="都有">儿女双全</option><option value="无">暂无子女</option></select><textarea value={profileInput.health} onChange={(e) => setProfileInput({...profileInput, health: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white h-36 outline-none text-xl" placeholder="您的健康关注点" /><button onClick={async () => { if(!profileInput.gender || !profileInput.age || !profileInput.family) return; const up = { ...profileInput, voice: 'Kore', voiceStyle: 'warm' }; 
            // 修复开场白失效问题：显式等待音频初始化完成
            try {
              await initAudioEngine(); 
              setProfile(up); 
              localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(up)); 
              // 立即切换模式
              setMode('IDLE'); 
              // 关键修复：将最新的 Profile 直接传给播放函数，避免 State 异步更新导致的问题
              await playWelcomeSequence(up);
            } catch(e) { console.error(e); }
          }} className="w-full py-6 bg-orange-600 text-white rounded-2xl text-2xl font-black mt-4 active:scale-95 transition-all">开启专属陪伴</button></div>
        </div>
      )}

      {mode === 'ONBOARDING' && (
        <div className="fixed inset-0 bg-black z-[2000] flex flex-col items-center justify-center p-10 text-center animate-fade-in" onPointerUp={(e) => { e.stopPropagation(); onPointerUp(e); }}>
          <div className="relative mb-14"><div className="absolute inset-[-50px] bg-orange-600 rounded-full blur-[80px] opacity-20 animate-pulse" /><div className="relative w-40 h-40 bg-gradient-to-tr from-orange-400 via-rose-500 to-amber-300 rounded-full flex items-center justify-center soul-core animate-fluid-lively shadow-4xl"><div className="w-10 h-10 bg-white/10 rounded-full animate-ping" /></div></div>
          <h1 className="text-5xl font-black text-white mb-3 tracking-tighter">触心陪伴</h1><p className="text-xl text-white/30 mb-16 font-medium">您的数字管家</p>
          <div className="p-8 bg-white/5 border border-white/10 rounded-[2.5rem] animate-pulse shadow-xl"><p className="text-3xl text-orange-500 font-black tracking-widest uppercase">点机屏幕 开始</p></div>
        </div>
      )}

      <style>{`
        @keyframes wave { 0%, 100% { height: 8px; transform: scaleY(0.7); opacity: 0.3; } 50% { height: 45px; transform: scaleY(1.2); opacity: 1; } }
        .animate-wave { animation: wave 1.2s infinite ease-in-out; }
        @keyframes fluid-lively { 0% { border-radius: 50% 50% 40% 60% / 60% 40% 50% 50%; transform: rotate(0deg) scale(1); } 33% { border-radius: 40% 60% 60% 40% / 40% 60% 40% 60%; transform: rotate(120deg) scale(1.03); } 66% { border-radius: 60% 40% 40% 60% / 50% 50% 60% 40%; transform: rotate(240deg) scale(0.98); } 100% { border-radius: 50% 50% 40% 60% / 60% 40% 50% 50%; transform: rotate(360deg) scale(1); } }
        .animate-fluid-lively { animation: fluid-lively 6s infinite linear; }
        @keyframes breath-quiet { 0%, 100% { transform: scale(1); opacity: 0.8; } 50% { transform: scale(1.04); opacity: 1; } }
        .animate-breath-quiet { animation: breath-quiet 8s infinite ease-in-out; }
        @keyframes night-pulse { 0% { opacity: 0.2; transform: scale(0.96); } 50% { opacity: 0.4; transform: scale(1.04); } 100% { opacity: 0.2; transform: scale(0.96); } }
        .animate-night-pulse { animation: night-pulse 5s infinite ease-in-out; }
        @keyframes pop { from { opacity: 0; transform: translateY(12px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
        .animate-pop { animation: pop 0.6s forwards cubic-bezier(0.16, 1, 0.3, 1); }
        /* 修复动画：移除垂直位移，改为轻微水平浮动，防止文字飞出屏幕 */
        @keyframes memo-fly { 0% { opacity: 0; transform: translateX(20px); } 15% { opacity: 1; transform: translateX(0); } 85% { opacity: 1; transform: translateX(0); } 100% { opacity: 0; transform: translateY(-10px); } }
        .animate-memo-fly { animation: memo-fly 2.5s forwards ease-in-out; }
        .custom-scroll::-webkit-scrollbar { width: 4px; }
        .custom-scroll::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.08); border-radius: 10px; }
        .animate-fade-in { animation: fade-in 0.4s forwards ease-out; }
        @keyframes fade-in { from { opacity: 0; } to { opacity: 1; } }
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
};

const root = createRoot(document.getElementById('root')!);
root.render(<TouchSoul />);
