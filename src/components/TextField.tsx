import { forwardRef, useId, useState } from 'react';
import { Platform, StyleSheet, TextInput, type TextInputProps, View } from 'react-native';

import { AppText } from './AppText';
import { colors, typography } from '../theme/tokens';

export type TextFieldProps = Pick<TextInputProps,
  'value' | 'onChangeText' | 'secureTextEntry' | 'keyboardType' | 'autoCapitalize' |
  'autoCorrect' | 'autoComplete' | 'textContentType' | 'returnKeyType' | 'onSubmitEditing' |
  'submitBehavior' | 'placeholder' | 'onFocus' | 'onBlur' | 'onPress'
> & {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  helperText?: string;
  showMessage?: boolean;
  showErrorInInput?: boolean;
  authError?: boolean;
  profileName?: boolean;
  error?: string;
  disabled?: boolean;
  keepColorsWhenDisabled?: boolean;
};

export const TextField = forwardRef<TextInput, TextFieldProps>(function TextField(
  { label, value, onChangeText, helperText, showMessage = true, showErrorInInput = false, authError, profileName, error, disabled = false,
    keepColorsWhenDisabled, onFocus, onBlur, placeholder, ...inputProps }, ref,
) {
  const labelId = useId();
  const [focused, setFocused] = useState(false);
  const message = error ? `오류: ${error}` : helperText;
  const inputError = showErrorInInput ? error : undefined;

  return (
    <View style={styles.field}>
      <AppText nativeID={labelId} style={styles.label}>{label}</AppText>
      <TextInput
        {...inputProps}
        ref={ref}
        value={inputError ? '' : value}
        placeholder={inputError ?? placeholder}
        onChangeText={(text) => { if (!disabled) onChangeText(text); }}
        accessibilityLabel={label}
        accessibilityLabelledBy={labelId}
        accessibilityHint={message}
        accessibilityState={{ disabled }}
        editable={!disabled}
        onFocus={event => { setFocused(true); onFocus?.(event); }}
        onBlur={event => { setFocused(false); onBlur?.(event); }}
        placeholderTextColor={inputError ? colors.textError : colors.textPlaceholder}
        selectionColor={colors.textLabel}
        style={[styles.input, profileName && Platform.OS === 'ios' ? styles.iosName : typography.input,
          !!error && styles.error, focused && !disabled && styles.focused, authError && !!error && styles.authError,
          disabled && !keepColorsWhenDisabled && styles.disabled]}
      />
      {showMessage && !inputError && !!message && <AppText style={styles.message} accessibilityLiveRegion="polite">{message}</AppText>}
    </View>
  );
});

const styles = StyleSheet.create({
  field: { gap: 8 },
  label: { ...typography.label, color: colors.textLabel },
  input: {
    color: colors.textPrimary, backgroundColor: colors.surfaceWhite,
    minHeight: 60, borderWidth: 2, borderColor: colors.border, borderRadius: 20,
    paddingHorizontal: 18, paddingVertical: 14,
  },
  // iOS 단일행 UITextField의 입력값과 안내 문구는 기본 글꼴 행 높이로 가운데 정렬한다.
  iosName: { fontFamily: typography.input.fontFamily, fontSize: typography.input.fontSize,
    letterSpacing: typography.input.letterSpacing, textAlign: 'left' },
  error: { borderColor: colors.textLabel },
  authError: { borderColor: colors.textError, borderWidth: 2, paddingHorizontal: 18, paddingVertical: 14 },
  focused: { borderColor: colors.textPrimary, borderWidth: 3, paddingHorizontal: 17, paddingVertical: 13 },
  disabled: { backgroundColor: colors.border, color: colors.textSecondary },
  message: { ...typography.label, fontFamily: typography.input.fontFamily, color: colors.textLabel },
});
