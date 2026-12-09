import * as AppleAuthentication from 'expo-apple-authentication';
import { ActivityIndicator, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';

import { useColorScheme } from '@/hooks/use-color-scheme';

type Props = {
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
};

/**
 * 애플 로그인 버튼 — 애플이 제공하는 공식 버튼(휴먼 인터페이스 가이드 문구·로고).
 * App Store 4.8: 다른 간편 로그인과 같은 위치·크기 → 카카오·네이버 버튼과 같은 높이 56·radius.
 * 다크 모드면 흰 버튼, 라이트 모드면 검은 버튼.
 */
export function AppleButton({ onPress, loading = false, disabled = false }: Props) {
  const { theme } = useUnistyles();
  const dark = useColorScheme() === 'dark';
  if (loading) {
    return (
      <View style={[styles.base, dark ? styles.light : styles.dark]}>
        <ActivityIndicator color={dark ? '#000000' : '#ffffff'} />
      </View>
    );
  }
  return (
    <View style={disabled ? styles.disabled : undefined} pointerEvents={disabled ? 'none' : 'auto'}>
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={
          dark
            ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
            : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
        }
        cornerRadius={theme.radius.button}
        style={styles.base}
        onPress={onPress}
      />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  base: {
    height: 56,
    borderRadius: theme.radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  dark: { backgroundColor: '#000000' },
  light: { backgroundColor: '#ffffff' },
  disabled: { opacity: 0.5 },
}));
