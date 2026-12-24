export type VoiceControls = {
  phase: 'idle' | 'preparing' | 'recording' | 'stopping' | 'ready' | 'sending' | 'pending' | 'blocked';
  dialog?: 'permission' | 'denied' | 'settings' | 'sendError' | 'recordingError' | 'tooLong' | 'tooLarge' | 'format' | 'network' | 'limited';
  pendingKind?: 'processing' | 'uncertain';
  retryAt?: number;
  onPress: () => void;
  onConfirm: () => void;
  onDismiss: () => void;
};
