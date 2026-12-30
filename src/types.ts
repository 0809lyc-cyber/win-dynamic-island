export interface BatteryInfo {
  has_battery: boolean;
  percentage: number;
  is_charging: boolean;
  ac_connected: boolean;
}

export interface MediaInfo {
  has_media: boolean;
  title: string;
  artist: string;
  is_playing: boolean;
  position_secs: number;
  duration_secs: number;
}

export interface ClipboardItem {
  id: number;
  text: string;
  timestamp: number;
}

export interface GameModeStatus {
  auto_enabled: boolean;
  manual_paused: boolean;
  fullscreen_detected: boolean;
  active: boolean;
}

export type IslandTab = 'media' | 'battery' | 'clipboard' | 'settings' | 'other';
