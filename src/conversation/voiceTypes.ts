export type TurnRecoveryView = {
  phase: 'checking' | 'thinking' | 'resuming';
  dialog?: 'network' | 'unknown' | 'limited';
  retryAt?: number;
  onCheck: () => void;
};

export type VoiceControls = {
  phase: 'idle' | 'preparing' | 'recording' | 'stopping' | 'ready' | 'sending' | 'pending' | 'blocked';
  dialog?: 'permission' | 'denied' | 'settings' | 'sendError' | 'recordingError' | 'tooLong' | 'tooLarge' | 'format' | 'network' | 'limited';
  rerecord?: boolean;
  pendingKind?: 'processing' | 'uncertain';
  subscribeMetering?: (receive: (db: number | undefined) => void) => () => void;
  retryAt?: number;
  onPress: () => void;
  onConfirm: () => void;
  onDismiss: () => void;
};
