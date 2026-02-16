const GAME_PROCESS_PATTERNS = [
  'fallout',
  'skyrim',
  'mass effect',
  'elden ring',
  'witcher',
  'cyberpunk',
  'unityplayer',
  'unreal',
  'steam',
  'epic',
  'gog',
  'origin',
];

export function isGameProcess(processName?: string): boolean {
  const normalized = String(processName || '').trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  return GAME_PROCESS_PATTERNS.some((pattern) => normalized.includes(pattern));
}
