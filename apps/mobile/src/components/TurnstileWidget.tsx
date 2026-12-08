import * as WebBrowser from 'expo-web-browser';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { WebView } from 'react-native-webview';
import { captchaTokenFrom } from '../lib/captcha';
import { resolveInstanceUrl } from '../lib/instance';
import { space } from '../theme/tokens';

/**
 * Cloudflare's human check, on a page the instance serves: Turnstile needs a
 * browser, and its token is only valid from the instance's own hostname. A token
 * is spent by the request that carries it: remount with a new `key` to get another.
 */
export function TurnstileWidget({ onToken }: { onToken: (token: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const uri = resolveInstanceUrl(
    `/api/v1/captcha/widget?lang=${encodeURIComponent(i18n.language)}`,
  );
  if (!uri) return null;

  return (
    <View style={styles.frame} accessibilityLabel={t('auth.captcha')}>
      <WebView
        source={{ uri }}
        // The challenge runs in `about:srcdoc` frames, which the default list hands to the OS.
        originWhitelist={['https://*', 'http://*', 'about:*']}
        onMessage={(event) => onToken(captchaTokenFrom(event.nativeEvent.data))}
        onError={() => onToken(null)}
        onHttpError={() => onToken(null)}
        onOpenWindow={(event) => void WebBrowser.openBrowserAsync(event.nativeEvent.targetUrl)}
        scrollEnabled={false}
        style={styles.web}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    height: 65,
    // Turnstile is at least 300 wide, more than the card's padding leaves on a 375 phone.
    marginHorizontal: -space.md,
  },
  web: {
    backgroundColor: 'transparent',
  },
});
