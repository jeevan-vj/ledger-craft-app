import type { TextInputProps } from 'react-native';

/** iOS autocorrect rewrites addresses ("gst-review@" became "get-review@"), so email keyboards turn it off. */
export function emailInputProps(keyboardType: TextInputProps['keyboardType']): Partial<TextInputProps> {
  if (keyboardType !== 'email-address') return {};
  return { autoCorrect: false, autoCapitalize: 'none', autoComplete: 'email', textContentType: 'emailAddress' };
}
