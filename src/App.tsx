import { useEffect, useRef, useState } from 'react';
import {
  Battery,
  BatteryCharging,
  Check,
  ClipboardList,
  Gamepad2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import {
  CURRENT_APP_VERSION,
  checkForAppUpdate,
  clearClipboardHistory,
  copyToClipboard,
  getBatteryInfo,
  getClipboardHistory,
  getGameModeStatus,
  getMediaInfo,
  onClipboardUpdated,
  onGameModeChanged,
  onSystemWoke,
  seekMedia,
  sendMediaControl,
  setAutoGameMode,
  setIslandExpanded,
  setManualGameMode,
} from './api';
import type {
  BatteryInfo,
  ClipboardItem,
  GameModeStatus,
  IslandTab,
  MediaInfo,
} from './types';

function formatTime(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

export function App() {
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<IslandTab>('media');
  const [battery, setBattery] = useState<BatteryInfo>({
    has_battery: true,
    percentage: 100,
    is_charging: false,
    ac_connected: true,
  });
  const [media, setMedia] = useState<MediaInfo>({
    has_media: false,
    title: '',
    artist: '',
    is_playing: false,
    position_secs: 0,
    duration_secs: 0,
  });
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekValue, setSeekValue] = useState(0);
  const [clips, setClips] = useState<ClipboardItem[]>([]);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [gameMode, setGameMode] = useState<GameModeStatus>({
    auto_enabled: true,
    manual_paused: false,
    fullscreen_detected: false,
    active: false,
  });
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMsg, setUpdateMsg] = useState('');
  const [updateUrl, setUpdateUrl] = useState('');
  const inFlightMediaRef = useRef(false);
  const lastExpandTimeRef = useRef(0);

  // Initial load + event listeners
  useEffect(() => {
    void getBatteryInfo().then(setBattery);
    void getMediaInfo().then(setMedia);
    void getClipboardHistory().then(setClips);
    void getGameModeStatus().then(setGameMode);

    let unlistenGame: (() => void) | undefined;
    let unlistenClip: (() => void) | undefined;
    let unlistenWake: (() => void) | undefined;

    void onGameModeChanged((status) => setGameMode(status)).then((fn) => {
      unlistenGame = fn;
    });
    void onClipboardUpdated((item) => {
      setClips((prev) => {
        if (prev[0]?.text === item.text) return prev;
        return [item, ...prev].slice(0, 15);
      });
    }).then((fn) => {
      unlistenClip = fn;
    });
    void onSystemWoke(() => {
      inFlightMediaRef.current = false;
      setIsSeeking(false);
      setExpanded(false);
      void getBatteryInfo().then(setBattery);
      void getMediaInfo().then((info) => {
        setMedia(info);
        setSeekValue(info.position_secs);
      });
      void getGameModeStatus().then(setGameMode);
    }).then((fn) => {
      unlistenWake = fn;
    });

    return () => {
      unlistenGame?.();
      unlistenClip?.();
      unlistenWake?.();
    };
  }, []);

  // Collapse when clicking outside the app window (ignore brief blur during expand resize)
  useEffect(() => {
    const handleBlur = () => {
      if (Date.now() - lastExpandTimeRef.current < 250) return;
      setExpanded(false);
    };
    window.addEventListener('blur', handleBlur);
    return () => window.removeEventListener('blur', handleBlur);
  }, []);

  // Resize native window so collapsed pill never blocks clicks on Chrome tabs around it
  useEffect(() => {
    if (expanded) {
      lastExpandTimeRef.current = Date.now();
      void setIslandExpanded(true);
      return;
    }
    const timer = window.setTimeout(() => {
      void setIslandExpanded(false);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  // Lightweight polling that pauses completely while Game Mode is active
  useEffect(() => {
    if (gameMode.active) return;

    const mediaTimer = window.setInterval(() => {
      if (inFlightMediaRef.current) return;
      inFlightMediaRef.current = true;
      void getMediaInfo()
        .then((info) => {
          setMedia(info);
          if (!isSeeking) {
            setSeekValue(info.position_secs);
          }
        })
        .finally(() => {
          inFlightMediaRef.current = false;
        });
    }, 1500);

    const batteryTimer = window.setInterval(() => {
      void getBatteryInfo().then(setBattery);
    }, 30000);

    return () => {
      window.clearInterval(mediaTimer);
      window.clearInterval(batteryTimer);
    };
  }, [gameMode.active, isSeeking]);

  const handleCopy = async (item: ClipboardItem) => {
    await copyToClipboard(item.text);
    setCopiedId(item.id);
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  const handleClearClips = async () => {
    await clearClipboardHistory();
    setClips([]);
  };

  const handleMediaAction = async (action: 'play_pause' | 'next' | 'prev') => {
    await sendMediaControl(action);
    window.setTimeout(() => {
      void getMediaInfo().then(setMedia);
    }, 220);
  };

  const batteryColor =
    battery.percentage <= 20
      ? 'var(--red)'
      : battery.percentage <= 40
        ? 'var(--amber)'
        : 'var(--green)';

  return (
    <div
      className="island-stage"
      onClick={() => {
        if (expanded) setExpanded(false);
      }}
    >
      <div
        className={`island ${expanded ? 'expanded' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          if (!expanded) setExpanded(true);
        }}
      >
        {/* Collapsed Pill */}
        <div className="pill-content">
          <div className="pill-left">
            <div className={`eq-bars ${media.is_playing && !gameMode.active ? 'playing' : ''}`}>
              <span className="eq-bar" />
              <span className="eq-bar" />
              <span className="eq-bar" />
            </div>
            <span className="pill-title">
              {media.has_media ? media.title : '靈動島'}
            </span>
          </div>
          <div className="pill-right">
            {battery.has_battery ? (
              <>
                {battery.is_charging ? (
                  <BatteryCharging size={14} color="var(--green)" />
                ) : (
                  <Battery size={14} color={batteryColor} />
                )}
                <span className="pill-battery">{battery.percentage}%</span>
              </>
            ) : (
              <Gamepad2 size={14} color="var(--text-muted)" />
            )}
          </div>
        </div>

        {/* Expanded View */}
        <div className="expanded-content" onClick={(e) => e.stopPropagation()}>
          <div className="tab-bar">
            <div className="tabs">
              <button
                className={`tab-btn ${activeTab === 'media' ? 'active' : ''}`}
                onClick={() => setActiveTab('media')}
              >
                <Music2 size={12} /> 音樂
              </button>
              <button
                className={`tab-btn ${activeTab === 'battery' ? 'active' : ''}`}
                onClick={() => setActiveTab('battery')}
              >
                <Battery size={12} /> 電量
              </button>
              <button
                className={`tab-btn ${activeTab === 'clipboard' ? 'active' : ''}`}
                onClick={() => setActiveTab('clipboard')}
              >
                <ClipboardList size={12} /> 剪貼簿
              </button>
              <button
                className={`tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
                onClick={() => setActiveTab('settings')}
              >
                <Gamepad2 size={12} /> 遊戲
              </button>
              <button
                className={`tab-btn ${activeTab === 'other' ? 'active' : ''}`}
                onClick={() => setActiveTab('other')}
              >
                <MoreHorizontal size={12} /> 其他
              </button>
            </div>
            <button
              className="close-btn"
              title="收合"
              onClick={() => setExpanded(false)}
            >
              <X size={13} />
            </button>
          </div>

          <div className="panel-body">
            {activeTab === 'media' && (
              <div>
                <div className="media-card">
                  <div className="album-art">
                    <Music2 size={24} color="#fff" />
                  </div>
                  <div className="media-meta">
                    <div className="media-title">
                      {media.has_media ? media.title : '目前沒有播放中的媒體'}
                    </div>
                    <div className="media-artist">
                      {media.has_media
                        ? media.artist || '未知演出者'
                        : '開啟 Spotify / YouTube 後自動偵測'}
                    </div>
                  </div>
                </div>
                <div className="seek-row">
                  <span className="seek-time">
                    {formatTime(isSeeking ? seekValue : media.position_secs)}
                  </span>
                  <input
                    type="range"
                    className="seek-slider"
                    min={0}
                    max={media.duration_secs > 0 ? Math.floor(media.duration_secs) : 100}
                    value={
                      media.duration_secs > 0
                        ? Math.min(
                            isSeeking ? seekValue : media.position_secs,
                            media.duration_secs
                          )
                        : 0
                    }
                    disabled={!media.has_media || media.duration_secs <= 0}
                    onMouseDown={() => setIsSeeking(true)}
                    onTouchStart={() => setIsSeeking(true)}
                    onChange={(e) => setSeekValue(Number(e.target.value))}
                    onMouseUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      setIsSeeking(false);
                      setMedia((prev) => ({ ...prev, position_secs: val }));
                      void seekMedia(val);
                    }}
                    onTouchEnd={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      setIsSeeking(false);
                      setMedia((prev) => ({ ...prev, position_secs: val }));
                      void seekMedia(val);
                    }}
                  />
                  <span className="seek-time end">
                    {formatTime(media.duration_secs)}
                  </span>
                </div>
                <div className="media-controls">
                  <button
                    className="ctrl-btn"
                    title="上一首"
                    onClick={() => void handleMediaAction('prev')}
                  >
                    <SkipBack size={15} />
                  </button>
                  <button
                    className="ctrl-btn primary"
                    title="播放 / 暫停"
                    onClick={() => void handleMediaAction('play_pause')}
                  >
                    {media.is_playing ? <Pause size={17} /> : <Play size={17} />}
                  </button>
                  <button
                    className="ctrl-btn"
                    title="下一首"
                    onClick={() => void handleMediaAction('next')}
                  >
                    <SkipForward size={15} />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'battery' && (
              <div className="battery-panel">
                <div className="battery-header">
                  <span className="battery-big">
                    {battery.has_battery ? `${battery.percentage}%` : 'AC 電源'}
                  </span>
                  <span className="battery-badge">
                    {battery.is_charging
                      ? '充電中'
                      : battery.ac_connected
                        ? '已接上電源'
                        : '電池供電中'}
                  </span>
                </div>
                <div className="battery-bar-bg">
                  <div
                    className="battery-bar-fill"
                    style={{
                      width: `${battery.has_battery ? battery.percentage : 100}%`,
                      background: batteryColor,
                    }}
                  />
                </div>
                <div className="battery-note">
                  {battery.has_battery
                    ? '每 30 秒低功耗更新一次，遊戲模式下暫停更新。'
                    : '偵測到桌機（無內建電池），目前使用電源供應。'}
                </div>
              </div>
            )}

            {activeTab === 'clipboard' && (
              <div>
                <div className="clip-header-actions">
                  <span>最近複製（點擊重新複製）</span>
                  {clips.length > 0 && (
                    <button className="text-link-btn" onClick={() => void handleClearClips()}>
                      <Trash2 size={11} style={{ verticalAlign: '-2px', marginRight: 2 }} />
                      清空
                    </button>
                  )}
                </div>
                {clips.length === 0 ? (
                  <div className="empty-state">目前還沒有剪貼簿紀錄</div>
                ) : (
                  <div className="clip-list">
                    {clips.map((item) => (
                      <button
                        key={item.id}
                        className="clip-item"
                        onClick={() => void handleCopy(item)}
                      >
                        <span className="clip-text">{item.text}</span>
                        {copiedId === item.id && <Check size={13} color="var(--green)" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'settings' && (
              <div className="settings-list">
                <div className="setting-row">
                  <div>
                    <div className="setting-title">自動遊戲模式</div>
                    <div className="setting-desc">
                      偵測全螢幕遊戲時自動隱藏並暫停偵測
                    </div>
                  </div>
                  <button
                    className={`toggle ${gameMode.auto_enabled ? 'on' : ''}`}
                    onClick={() =>
                      void setAutoGameMode(!gameMode.auto_enabled).then(setGameMode)
                    }
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
                <div className="setting-row">
                  <div>
                    <div className="setting-title">立即進入遊戲模式</div>
                    <div className="setting-desc">
                      可從右下角系統匣隨時恢復顯示
                    </div>
                  </div>
                  <button
                    className={`toggle ${gameMode.manual_paused ? 'on' : ''}`}
                    onClick={() =>
                      void setManualGameMode(!gameMode.manual_paused).then(setGameMode)
                    }
                  >
                    <span className="toggle-knob" />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'other' && (
              <div className="settings-list">
                <div className="setting-row">
                  <div>
                    <div className="setting-title">檢查更新</div>
                    <div className="setting-desc">
                      {updateMsg || `目前版本 v${CURRENT_APP_VERSION}（點擊右側檢查）`}
                    </div>
                  </div>
                  <button
                    className="ctrl-btn"
                    style={{ width: 28, height: 28 }}
                    title="檢查更新"
                    disabled={checkingUpdate}
                    onClick={async () => {
                      setCheckingUpdate(true);
                      setUpdateMsg('檢查中…');
                      setUpdateUrl('');
                      const res = await checkForAppUpdate();
                      setUpdateMsg(res.message);
                      if (res.downloadUrl) {
                        setUpdateUrl(res.downloadUrl);
                      }
                      setCheckingUpdate(false);
                    }}
                  >
                    <RefreshCw size={13} />
                  </button>
                </div>
                {updateUrl && (
                  <a
                    href={updateUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="clip-item"
                    style={{ justifyContent: 'center', color: 'var(--accent)', textDecoration: 'none' }}
                  >
                    下載最新版本 (.exe)
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
