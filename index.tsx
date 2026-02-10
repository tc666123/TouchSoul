
import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI, Modality } from "@google/genai";

/**
 * TouchSoul v8.0.0 - 稳定内核重置版
 */

// --- 核心配置 ---
const AI_MODEL_TEXT = 'gemini-3-flash-preview';
const AI_MODEL_TTS = 'gemini-2.5-flash-preview-tts';

// 升级 Key 以强制重置数据
const STORAGE_KEYS = {
  PROFILE: 'ts_profile_v50_reset',
  CONTACT: 'ts_contact_v50_reset',
  MEMOS: 'ts_memos_v50_reset'
};

const VOICE_PRESETS = [
  { id: 'Kore', name: '优雅奶奶', desc: '慈祥年迈，语速缓慢' },
  { id: 'Puck', name: '睿智爷爷', desc: '深沉浑厚，富有阅历' },
  { id: 'Zephyr', name: '邻家大姐', desc: '干练亲切，温暖如家' },
  { id: 'Charon', name: '活力小伙', desc: '阳光积极，充满朝气' }
];

const STYLE_PRESETS = [
  { id: 'warm', name: '慈祥温润', instruction: '语气极度柔和，充满爱意，多用鼓励性词汇，像亲人在耳边呢喃。' },
  { id: 'happy', name: '热情洋溢', instruction: '语气高昂活泼，充满能量，像老友重逢般兴奋。' },
  { id: 'calm', name: '专业沉稳', instruction: '语气平和，条理清晰，以科学严谨的态度给予长辈式的关怀。' },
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

// 带有超时控制的 AI 请求封装
const generateContentWithTimeout = async (aiModel: any, params: any, timeoutMs: number = 10000) => {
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

  const interactionRef = useRef({
    lastTap: 0, clickTimer: null as any, longPressTimer: null as any, startPos: { x: 0, y: 0 }, isMoving: false, isLongPress: false
  });

  const getTargetVoice = () => profile?.voice || 'Kore';
  const getTargetStyle = () => STYLE_PRESETS.find(s => s.id === (profile?.voiceStyle || 'warm'))?.instruction || '';

  // --- 初始化 ---
  useEffect(() => {
    // 每次部署或刷新，如果 Key 变了，这里自然拿不到旧数据，实现重置
    const sc = localStorage.getItem(STORAGE_KEYS.CONTACT); 
    if (sc) {
      const parsed = JSON.parse(sc);
      setContact(parsed);
      setSettingsInput(parsed);
    }
    const sm = localStorage.getItem(STORAGE_KEYS.MEMOS); 
    if (sm) setMemos(JSON.parse(sm));
    
    // 语音识别初始化 (仅定义，不自动开始)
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
    if (currentSourceRef.current) {
      try {
        currentSourceRef.current.stop();
        currentSourceRef.current.onended = null; 
        currentSourceRef.current.disconnect();
      } catch (e) {}
      currentSourceRef.current = null;
    }
  };

  const speak = async (text: string, forceVoice?: string) => {
    if (!text || !aiRef.current) return;
    
    stopCurrentSpeech(); 
    
    if (!audioContextRef.current) await initAudioEngine();
    
    try {
      if (audioContextRef.current?.state === 'suspended') {
        await audioContextRef.current.resume();
      }

      const cleanTextForSpeech = text
        .replace(/\[([\s\S]+?)\]\(([\s\S]+?)\)/g, '$1')
        .replace(/备忘提取[\s\S]*$/, '')
        .replace(/[a-zA-Z]/g, ''); 
        
      const voiceId = forceVoice || profile?.voice || 'Kore';
      const styleInstruction = getTargetStyle();

      const response: any = await generateContentWithTimeout(aiRef.current!.models, {
        model: AI_MODEL_TTS,
        contents: [{ parts: [{ text: `必须全程中文。严禁英文。${styleInstruction}。确保语义完整，严禁中途断句。严禁截断“星期二”或“傍晚”等词。连贯播报：${cleanTextForSpeech}` }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voiceId } } },
        },
      }, 15000); // TTS 可以稍微长一点超时

      const audioData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (audioData && audioContextRef.current) {
        const buffer = await decodeAudioData(decodeBase64(audioData), audioContextRef.current);
        const source = audioContextRef.current.createBufferSource();
        source.buffer = buffer;
        source.connect(audioContextRef.current.destination);
        setAiResponse(text);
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
    } catch (e) { 
      setMode('IDLE'); 
      isIntroPlayingRef.current = false;
    }
  };

  const handleAIAction = async (input: string, isBrief: boolean) => {
    if (isIntroPlayingRef.current && isBrief) return;
    if (!aiRef.current) return;
    
    stopCurrentSpeech(); 
    setMode('THINKING');
    
    const today = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    const nowTime = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const nextMemo = memos.find(m => !m.completed);
    const memoInfo = nextMemo ? `您的下一条安排是：${nextMemo.time}，内容是 ${nextMemo.title}` : "暂无待办事项。";

    const briefPrompt = `
      今天是${today}，现在是${nowTime}。位置：${locationRef.current}。
      生成“日常陪伴简报”：
      1. 开场问候，根据模式（${modeIndex === 0 ? '热闹' : '安静'}）调整语气。
      2. 天气与出行。
      3. 2条民生资讯（带中文标题和链接）。
      4. 健康提醒。
      5. 备忘：${memoInfo}。
      要求：严禁英文。语句完整。语气：${modeIndex === 0 ? '热情' : '平和'}。
    `;
    
    const sys = `
    你是"触心"管家。
    用户：${profile?.age || '70'}岁${profile?.gender || '长辈'}。
    模式：${modeIndex === 0 ? '热闹' : modeIndex === 1 ? '安静' : '守护'}。
    准则：
    1. 热闹模式：热情主动。安静模式：平和精简。
    2. 深度陪伴：长按时提供情感支持。
    3. 严禁英文（URL除外）。输出完整。
    4. 记事提取：备忘提取：[任务] 提醒时间：[时间]。
    `;

    try {
      const res: any = await generateContentWithTimeout(aiRef.current.models, {
        model: AI_MODEL_TEXT,
        contents: isBrief ? briefPrompt : input || "老伙计，想聊点什么？",
        config: { systemInstruction: sys, tools: [{ googleSearch: {} }], maxOutputTokens: 800 }
      }, 10000); // 10秒超时
      
      let responseText = res.text || "我在呢。";
      
      const memoExtractMatch = responseText.match(/备忘提取：([\s\S]+?)\s*提醒时间：([\s\S]+?)$|备忘提取：([\s\S]+?)\s*提醒时间：([\s\S]+?)\n/);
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
    } catch (err) { 
      setMode('IDLE'); 
    }
  };

  const startHeartRateMeasure = async () => {
    stopCurrentSpeech();
    setIsNightDimmed(false);
    
    if (videoRef.current?.srcObject) {
      const prevStream = videoRef.current.srcObject as MediaStream;
      prevStream.getTracks().forEach(t => { t.stop(); t.enabled = false; });
      videoRef.current.srcObject = null;
    }

    setMode('HEART_RATE'); setIsMeasuring(true); setHeartResult(null); setRealtimeBpm(0);
    try {
      // 使用更保守的分辨率，避免 OverconstrainedError
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { facingMode: 'environment', width: { ideal: 128 }, height: { ideal: 128 } } 
      });
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        try { await videoRef.current.play(); } catch (pErr) {}
        
        const track = stream.getVideoTracks()[0];
        
        // 增强版：开启闪光灯，带异常捕获
        const tryEnableTorch = async (retries = 3) => {
           if(retries <= 0) return;
           try {
             const caps = track.getCapabilities() as any;
             if (caps && (caps.torch || caps.fillLightMode)) {
                // 某些设备需要先等待一小会儿
                await new Promise(r => setTimeout(r, 200));
                await track.applyConstraints({ advanced: [{ torch: true }] } as any).catch(e => {
                     return track.applyConstraints({ advanced: [{ fillLightMode: "flash" }] } as any);
                });
             }
           } catch(e) {
             console.warn("Torch failed", e);
             setTimeout(() => tryEnableTorch(retries - 1), 500);
           }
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
            // 降低采样分辨率至 32x32，极大提升性能
            ctx.drawImage(videoRef.current, 0, 0, 32, 32);
            const pixels = ctx.getImageData(0, 0, 32, 32).data;
            let totalRed = 0;
            let totalBright = 0;
            const len = pixels.length;
            
            // 全像素遍历 (32*32=1024点，非常快)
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
            
            // 阈值检测：太暗或红色分量不足（手指未覆盖）
            if (frameBrightAvg < 15 || avgRed < 40) {
                setHeartResult("请将手指完全覆盖摄像头和闪光灯");
            } else {
                setHeartResult(null); 
            }
            
            history.push(avgRed); 
            if (history.length > 30) history.shift();
            
            if (history.length === 30) {
              const localAvg = history.reduce((a,b)=>a+b, 0) / 30;
              const current = history[history.length-1];
              
              if (current > localAvg * 1.003 && avgRed > 60) { // 稍微提高阈值，减少噪音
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

  const handleDial = () => {
    if (isDialingRef.current) return;
    isDialingRef.current = true;
    if (emergencyTimerRef.current) clearInterval(emergencyTimerRef.current);
    window.location.href = `tel:${contact?.phone || '110'}`;
    setTimeout(() => { isDialingRef.current = false; }, 3000); 
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.no-trigger')) return;
    if (['CALENDAR', 'MEMO_FORM', 'PROFILING', 'SETTINGS', 'HEART_RATE'].includes(mode)) return;
    
    stopCurrentSpeech(); 
    initAudioEngine();
    
    interactionRef.current.startPos = { x: e.clientX, y: e.clientY };
    interactionRef.current.isMoving = false; 
    interactionRef.current.isLongPress = false;
    transcriptRef.current = ''; 
    setLiveTranscript(''); 
    
    if (interactionRef.current.longPressTimer) clearTimeout(interactionRef.current.longPressTimer);
    
    interactionRef.current.longPressTimer = setTimeout(() => {
      if (!interactionRef.current.isMoving && mode !== 'EMERGENCY') {
        interactionRef.current.isLongPress = true; 
        setMode('LISTENING');
        if (recognitionRef.current) {
          try { 
            recognitionRef.current.start(); 
          } catch(err) {}
        }
      }
    }, 600);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (interactionRef.current.longPressTimer) clearTimeout(interactionRef.current.longPressTimer);
    const target = e.target as HTMLElement;
    if (target.closest('.no-trigger')) return;
    
    if (mode === 'NIGHT_GUARDIAN') { 
      setIsNightDimmed(false); 
      finalizeNightGuardian(); 
      return; 
    }

    if (['CALENDAR', 'MEMO_FORM', 'PROFILING', 'SETTINGS', 'HEART_RATE'].includes(mode)) return;
    
    if (mode === 'ONBOARDING') {
      const saved = localStorage.getItem(STORAGE_KEYS.PROFILE);
      if (saved) { 
        setProfile(JSON.parse(saved)); 
        setMode('IDLE'); 
        initAudioEngine(); 
        playWelcomeSequence(); 
      } else { 
        setMode('PROFILING'); 
      }
      return;
    }

    const dx = e.clientX - interactionRef.current.startPos.x;
    const dy = e.clientY - interactionRef.current.startPos.y;

    if (interactionRef.current.isMoving) {
      if (interactionRef.current.isLongPress) return;
      
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        let nextIdx = modeIndex;
        if (dx < -60) nextIdx = (modeIndex + 1) % 3; else if (dx > 60) nextIdx = (modeIndex - 1 + 3) % 3;
        setModeIndex(nextIdx);
        setIsNightDimmed(false); 
        if (nextIdx === 2) { setMode('NIGHT_GUARDIAN'); speak("夜间守护模式已开启。我会为您守护安稳梦乡，晚安。"); }
        else if (nextIdx === 1) { setMode('IDLE'); speak("开启安静陪伴模式。我就在这里静静陪着您。"); }
        else { setMode('IDLE'); speak("开启热闹模式啦！我会陪您多说说话。"); }
      }
      return; 
    }

    if (interactionRef.current.isLongPress) {
      if (recognitionRef.current) try { recognitionRef.current.stop(); } catch(err){}
      
      const capturedText = transcriptRef.current;
      
      if (capturedText && capturedText.trim().length > 0) {
        handleAIAction(capturedText, false);
      } else {
        setMode('IDLE');
      }
      return;
    }

    if (!interactionRef.current.isMoving && mode !== 'EMERGENCY') {
      const now = Date.now();
      if (now - interactionRef.current.lastTap < 350) {
        if (interactionRef.current.clickTimer) clearTimeout(interactionRef.current.clickTimer);
        setMode('EMERGENCY'); speak("紧急呼救。"); handleDial();
      } else {
        interactionRef.current.lastTap = now;
        interactionRef.current.clickTimer = setTimeout(() => { 
          if (['IDLE', 'SPEAKING'].includes(mode)) handleAIAction("", true); 
        }, 350);
      }
    }
  };

  const finalizeNightGuardian = async () => {
    if (!aiRef.current) return;
    setMode('THINKING');
    try {
      const res: any = await generateContentWithTimeout(aiRef.current.models, {
        model: AI_MODEL_TEXT, contents: `清晨温情问候。`,
        config: { systemInstruction: `你是守护者。纯中文，完整长句。`, maxOutputTokens: 600 }
      });
      setMode('IDLE'); await speak(res.text || "早安，昨晚睡得好吗？");
    } catch (e) { setMode('IDLE'); speak("早安！我守了您一整夜。"); }
  };

  const playWelcomeSequence = async () => {
    isIntroPlayingRef.current = true;
    const welcomeText = `您好！我是您的触心管家。很高兴为您服务。为了方便您使用，我为您详细介绍一下：第一，单次点击屏幕任何地方，我会为您播报当前的时间、天气、最新的新闻和您的健康建议。第二，长按住屏幕不放直接对我说话，松开手我就能听懂并回答您。如果您说“提醒我明天喝茶”，我会自动为您记在右上角的记事本里。第三，在屏幕上左右滑动，可以切换热闹模式、安静模式或夜间守护模式。第四，如果您遇到紧急情况，快速双击屏幕，我会立刻为您呼叫紧急联系人。右上角还有记事本按钮和测心率按钮。现在，让我们开启精彩的一天吧！`;
    await speak(welcomeText);
  };

  return (
    <div 
      className={`fixed inset-0 w-full h-full flex flex-col items-center transition-all duration-1000 select-none overflow-hidden touch-none ${mode === 'EMERGENCY' ? 'bg-[#300000]' : modeIndex === 2 ? 'bg-[#05001a]' : modeIndex === 0 ? 'bg-[#0a0000]' : 'bg-[#000805]'}`}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => {
        const dx = Math.abs(e.clientX - interactionRef.current.startPos.x);
        const dy = Math.abs(e.clientY - interactionRef.current.startPos.y);
        if (dx > 12 || dy > 12) {
          interactionRef.current.isMoving = true;
          // 关键修复：一旦滑动，立即清除长按计时器，防止触发语音识别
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

      {mode === 'HEART_RATE' && (
        <div className="fixed inset-0 bg-black z-[1001] flex flex-col items-center justify-center p-6 animate-fade-in no-trigger overflow-y-auto">
          <button onClick={() => { setIsMeasuring(false); const s = videoRef.current?.srcObject as MediaStream; if(s) s.getTracks().forEach(t => t.stop()); setMode('IDLE'); }} className="no-trigger fixed top-8 right-8 w-16 h-16 bg-white/10 rounded-full flex items-center justify-center text-white text-4xl active:scale-90 z-[1002]">&times;</button>
          <video ref={videoRef} className="hidden" playsInline muted /><canvas ref={canvasRef} className="hidden" width="32" height="32" />
          <div className="flex flex-col items-center text-center w-full max-w-sm">
            <h3 className="mb-2 text-white/60 text-2xl font-black underline decoration-red-500 underline-offset-8">核心原理：PPG光电测量</h3>
            <p className="mb-8 text-white/30 text-lg font-bold px-4">闪光灯照亮指尖，摄像头捕捉血流变化。</p>
            <div className="relative" style={{ transform: `scale(${isMeasuring ? heartScaleRef.current : 1})`, transition: 'transform 0.1s linear' }}><span className={`text-[8rem] sm:text-[10rem] ${isMeasuring ? 'text-red-500 drop-shadow-[0_0_40px_rgba(239,68,68,0.4)]' : 'text-white/10'}`}>❤️</span></div>
            <div className="mt-6 flex items-baseline"><span className="text-7xl font-black text-white">{realtimeBpm || '--'}</span><span className="text-2xl text-white/40 ml-2 font-bold uppercase">Bpm</span></div>
            <div className="mt-8 h-20 flex items-center justify-center w-full">{isMeasuring ? <p className="text-2xl text-orange-400 font-bold animate-pulse">测量中，请稳住手指...</p> : <p className="text-xl text-white font-medium px-4">{heartResult || "请将手指按住后置摄像头"}</p>}</div>
            {!isMeasuring && <button onClick={() => setMode('IDLE')} className="mt-8 px-12 py-5 bg-white/10 text-white rounded-2xl text-2xl font-black border border-white/10 shadow-lg">完成返回</button>}
          </div>
        </div>
      )}

      {mode === 'CALENDAR' && (
        <div className="fixed inset-0 bg-[#050505] z-[1001] flex flex-col p-6 animate-fade-in no-trigger safe-bottom overflow-hidden">
          <div className="flex justify-between items-center mb-6 shrink-0"><div className="min-w-0"><h2 className="text-4xl font-black text-white tracking-tight">我的安排</h2><p className="text-white/40 text-sm font-bold mt-1">标记已完成任务</p></div><div className="flex gap-4 shrink-0"><button onClick={() => { setMemoInput({time:'', content:''}); setMode('MEMO_FORM'); }} className="no-trigger w-14 h-14 bg-rose-600 rounded-2xl text-white text-3xl font-bold shadow-xl active:scale-90 flex items-center justify-center">+</button><button onClick={() => setMode('IDLE')} className="no-trigger w-14 h-14 bg-white/10 rounded-2xl text-white text-3xl border border-white/10 flex items-center justify-center">&times;</button></div></div>
          <div className="flex-1 overflow-y-auto custom-scroll space-y-5 pb-20 min-h-0">
            {memos.length === 0 ? ( <div className="h-48 flex flex-col items-center justify-center text-white/5"><p className="text-3xl font-black">暂时没有记事</p></div> ) : memos.map(memo => (
              <div key={memo.id} className={`bg-white/[0.04] border ${memo.completed ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-white/10'} p-5 rounded-[2rem] flex items-start gap-5 shadow-xl`}>
                <div className={`w-14 h-14 shrink-0 rounded-2xl border flex items-center justify-center transition-colors ${memo.completed ? 'bg-emerald-600 border-emerald-400' : 'bg-rose-600 border-rose-400'}`}><span className="text-xl font-black text-white">记</span></div>
                <div className="flex-1 min-w-0">
                  <div className={`px-3 py-1 rounded-lg text-xs font-black mb-2 inline-block shadow-inner ${memo.completed ? 'bg-emerald-500/20 text-emerald-400' : 'bg-white/10 text-orange-400'}`}>{memo.time}</div>
                  <h3 className={`text-xl font-bold leading-tight break-words ${memo.completed ? 'text-white/30 line-through' : 'text-white'}`}>{memo.title}</h3>
                  <div className="flex gap-4 mt-5"><button onClick={() => { const up = memos.map(m => m.id === memo.id ? { ...m, completed: !m.completed } : m); setMemos(up); localStorage.setItem(STORAGE_KEYS.MEMOS, JSON.stringify(up)); }} className={`flex-1 py-3 font-bold rounded-xl text-base shadow-md ${memo.completed ? 'bg-emerald-700/40 text-white/50' : 'bg-emerald-600 text-white'}`}>{memo.completed ? '还原' : '完成'}</button><button onClick={() => { const up = memos.filter(m => m.id !== memo.id); setMemos(up); localStorage.setItem(STORAGE_KEYS.MEMOS, JSON.stringify(up)); }} className="px-5 py-3 bg-red-600/10 text-red-500 font-bold rounded-xl text-base border border-red-500/20">删除</button></div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {mode === 'MEMO_FORM' && (
        <div className="fixed inset-0 bg-[#0a0a0a] z-[1200] flex flex-col p-6 animate-fade-in no-trigger safe-bottom">
          <div className="max-w-md mx-auto w-full flex flex-col h-full overflow-hidden"><h2 className="text-3xl font-black text-orange-500 mb-6 text-center shrink-0">添加新记事</h2><div className="space-y-6 flex-1 overflow-y-auto pr-2 custom-scroll min-h-0"><div className="flex flex-col gap-2"><label className="text-white/50 text-[10px] font-black uppercase tracking-widest">提醒时间</label><input type="text" value={memoInput.time} onChange={(e) => setMemoInput({...memoInput, time: e.target.value})} className="w-full bg-white/5 border-2 border-white/10 p-4 rounded-xl text-white outline-none text-lg font-bold focus:border-orange-500/50 transition-colors" placeholder="如: 明早八点" /></div><div className="flex flex-col gap-2"><label className="text-white/50 text-[10px] font-black uppercase tracking-widest">具体内容</label><textarea value={memoInput.content} onChange={(e) => setMemoInput({...memoInput, content: e.target.value})} className="w-full bg-white/5 border-2 border-white/10 p-4 rounded-xl text-white outline-none text-lg font-bold h-40 focus:border-orange-500/50 transition-colors resize-none" placeholder="记点什么？" /></div></div><div className="grid grid-cols-2 gap-4 pt-6 shrink-0"><button onClick={() => setMode('CALENDAR')} className="py-5 bg-white/5 text-white/40 rounded-2xl text-lg font-black active:scale-95">取消</button><button onClick={() => { if(!memoInput.time || !memoInput.content) return; let up = [{ id: Date.now().toString(), title: memoInput.content.substring(0, 15), time: memoInput.time, originalText: memoInput.content, timestamp: Date.now(), completed: false }, ...memos]; setMemos(up); localStorage.setItem(STORAGE_KEYS.MEMOS, JSON.stringify(up)); setMode('CALENDAR'); }} className="py-5 bg-orange-600 text-white rounded-2xl text-lg font-black shadow-xl active:scale-95">保存记事</button></div></div>
        </div>
      )}

      {mode === 'SETTINGS' && (
        <div className="fixed inset-0 bg-black/95 z-[1001] flex items-center justify-center p-6 animate-fade-in overflow-y-auto no-trigger">
          <div className="bg-[#1a1a1a] border border-white/10 p-8 rounded-[3rem] w-full max-w-sm shadow-4xl my-auto"><h2 className="text-3xl font-black text-rose-500 mb-8 text-center">偏好与联系人</h2><div className="mb-6"><label className="text-white/50 text-[10px] font-black block mb-4 uppercase tracking-widest">性格表达</label><div className="grid grid-cols-2 gap-3">{STYLE_PRESETS.map(s => (<button key={s.id} onClick={() => { const up = { ...profile!, voiceStyle: s.id }; setProfile(up); speak("我已经准备好用这种新风格为您服务了。"); }} className={`py-4 rounded-xl text-xs font-black border-2 transition-all ${profile?.voiceStyle === s.id ? 'bg-cyan-600 border-cyan-400 text-white' : 'bg-white/5 border-white/5 text-white/50'}`}>{s.name}</button>))}</div></div><div className="mb-8"><label className="text-white/50 text-[10px] font-black block mb-4 uppercase tracking-widest">声音音色</label><div className="grid grid-cols-2 gap-3">{VOICE_PRESETS.map(v => (<button key={v.id} onClick={() => { const up = { ...profile!, voice: v.id }; setProfile(up); speak(`新声音设置好了。`, v.id); }} className={`py-4 rounded-xl text-xs font-black border-2 transition-all ${profile?.voice === v.id ? 'bg-orange-600 border-orange-400 text-white' : 'bg-white/5 border-white/5 text-white/50'}`}>{v.name}</button>))}</div></div><div className="mb-8 space-y-4"><label className="text-white/50 text-[10px] font-black block uppercase tracking-widest">紧急联系人</label><input type="text" value={settingsInput.name} onChange={(e) => setSettingsInput({...settingsInput, name: e.target.value})} className="w-full bg-white/5 p-4 rounded-xl text-white outline-none text-base border border-white/5" placeholder="称呼 (如: 儿子)" /><input type="tel" value={settingsInput.phone} onChange={(e) => setSettingsInput({...settingsInput, phone: e.target.value})} className="w-full bg-white/5 p-4 rounded-xl text-white outline-none text-base border border-white/5" placeholder="号码" /></div><div className="grid grid-cols-2 gap-4"><button onClick={() => setMode('IDLE')} className="py-4 bg-white/5 text-white/30 rounded-xl font-black">取消</button><button onClick={() => { if(!settingsInput.name || settingsInput.phone.length < 5) return; setContact(settingsInput); localStorage.setItem(STORAGE_KEYS.CONTACT, JSON.stringify(settingsInput)); setMode('IDLE'); speak("保存成功。"); }} className="py-4 bg-rose-600 text-white rounded-xl font-black">保存</button></div></div>
        </div>
      )}

      {mode === 'PROFILING' && (
        <div className="fixed inset-0 bg-black/98 z-[1100] flex items-center justify-center p-6 animate-fade-in no-trigger overflow-y-auto">
          <div className="bg-[#1a1a1a] border border-white/10 p-8 rounded-[3.5rem] w-full max-w-sm shadow-4xl text-center space-y-5 my-auto"><h2 className="text-4xl font-black text-orange-500 mb-6">个人信息登记</h2><select value={profileInput.gender} onChange={(e) => setProfileInput({...profileInput, gender: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white outline-none text-xl"><option value="">您的性别</option><option value="男">爷爷/男</option><option value="女">奶奶/女</option></select><input type="number" value={profileInput.age} onChange={(e) => setProfileInput({...profileInput, age: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white outline-none text-xl" placeholder="您的年龄" /><select value={profileInput.family} onChange={(e) => setProfileInput({...profileInput, family: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white outline-none text-xl"><option value="">子女情况</option><option value="有儿子">有儿子</option><option value="有女儿">有女儿</option><option value="都有">儿女双全</option><option value="无">暂无子女</option></select><textarea value={profileInput.health} onChange={(e) => setProfileInput({...profileInput, health: e.target.value})} className="w-full bg-[#333] border-2 border-white/5 p-5 rounded-2xl text-white h-36 outline-none text-xl" placeholder="您的健康关注点" /><button onClick={async () => { if(!profileInput.gender || !profileInput.age || !profileInput.family) return; const up = { ...profileInput, voice: 'Kore', voiceStyle: 'warm' }; await initAudioEngine(); setProfile(up); localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(up)); setMode('IDLE'); playWelcomeSequence(); }} className="w-full py-6 bg-orange-600 text-white rounded-2xl text-2xl font-black mt-4 active:scale-95 transition-all">开启专属陪伴</button></div>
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
