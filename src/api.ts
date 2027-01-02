import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { BatteryInfo, ClipboardItem, GameModeStatus, MediaInfo } from './types';

const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function getBatteryInfo(): Promise<BatteryInfo> {
  if (!isTauri()) {
    return { has_battery: true, percentage: 86, is_charging: false, ac_connected: false };
  }
  return invoke<BatteryInfo>('get_battery_info');
}

export async function getMediaInfo(): Promise<MediaInfo> {
  if (!isTauri()) {
    return {
      has_media: true,
      title: 'Midnight City',
      artist: 'M83',
      is_playing: true,
      position_secs: 64,
      duration_secs: 243,
    };
  }
  return invoke<MediaInfo>('get_media_info');
}

export async function sendMediaControl(action: 'play_pause' | 'next' | 'prev'): Promise<boolean> {
  if (!isTauri()) return true;
  return invoke<boolean>('media_control', { action });
}

export async function seekMedia(positionSecs: number): Promise<boolean> {
  if (!isTauri()) return true;
  return invoke<boolean>('seek_media', { positionSecs });
}

export async function getClipboardHistory(): Promise<ClipboardItem[]> {
  if (!isTauri()) {
    return [
      { id: 1, text: 'https://github.com/', timestamp: Date.now() / 1000 - 30 },
      { id: 2, text: 'npm run tauri build', timestamp: Date.now() / 1000 - 120 },
    ];
  }
  return invoke<ClipboardItem[]>('get_clipboard_history');
}

export async function copyToClipboard(text: string): Promise<void> {
  if (!isTauri()) {
    await navigator.clipboard?.writeText(text);
    return;
  }
  return invoke<void>('copy_to_clipboard', { text });
}

export async function clearClipboardHistory(): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>('clear_clipboard_history');
}

export async function getGameModeStatus(): Promise<GameModeStatus> {
  if (!isTauri()) {
    return {
      auto_enabled: true,
      manual_paused: false,
      fullscreen_detected: false,
      active: false,
    };
  }
  return invoke<GameModeStatus>('get_game_mode_status');
}

export async function setAutoGameMode(enabled: boolean): Promise<GameModeStatus> {
  if (!isTauri()) {
    return {
      auto_enabled: enabled,
      manual_paused: false,
      fullscreen_detected: false,
      active: false,
    };
  }
  return invoke<GameModeStatus>('set_auto_game_mode', { enabled });
}

export async function setManualGameMode(paused: boolean): Promise<GameModeStatus> {
  if (!isTauri()) {
    return {
      auto_enabled: true,
      manual_paused: paused,
      fullscreen_detected: false,
      active: paused,
    };
  }
  return invoke<GameModeStatus>('set_manual_game_mode', { paused });
}

export async function onGameModeChanged(
  callback: (status: GameModeStatus) => void
): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<GameModeStatus>('game-mode-changed', (event) => callback(event.payload));
}

export async function onClipboardUpdated(
  callback: (item: ClipboardItem) => void
): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<ClipboardItem>('clipboard-updated', (event) => callback(event.payload));
}

export const CURRENT_APP_VERSION = '0.2.4';

export async function setIslandExpanded(expanded: boolean): Promise<void> {
  if (!isTauri()) return;
  return invoke<void>('set_island_expanded', { expanded });
}

export async function onSystemWoke(callback: () => void): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen('system-woke', () => callback());
}

export async function checkForAppUpdate(): Promise<{
  status: 'up-to-date' | 'available' | 'error';
  message: string;
  downloadUrl?: string;
}> {
  try {
    const res = await fetch(
      'https://api.github.com/repos/0809lyc-cyber/win-dynamic-island/releases/latest',
      { headers: { Accept: 'application/vnd.github+json' } }
    );
    if (!res.ok) {
      throw new Error(`無法連線到 GitHub (${res.status})`);
    }
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      assets?: { name?: string; browser_download_url?: string }[];
    };
    const latestTag = (data.tag_name || '').replace(/^v/, '');
    if (!latestTag || latestTag === CURRENT_APP_VERSION) {
      return {
        status: 'up-to-date',
        message: `目前已是最新版本 (v${CURRENT_APP_VERSION})`,
      };
    }
    const exeAsset = data.assets?.find((a) => a.name?.endsWith('.exe'));
    return {
      status: 'available',
      message: `發現新版本 v${latestTag}`,
      downloadUrl: exeAsset?.browser_download_url || data.html_url,
    };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : '檢查更新失敗',
    };
  }
}
