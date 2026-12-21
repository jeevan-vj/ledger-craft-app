import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useTheme } from '@/theme';

export const BRAND_NAME = 'EasyBizInvoice';

/**
 * The EasyBizInvoice app icon as an in-app mark. Use it wherever the product
 * identifies itself (auth screens, launch loading); never letter monograms.
 */
export function BrandMark({ size = 56 }: { size?: number }) {
  const { colors } = useTheme();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.frame,
        { width: size, height: size, borderRadius: Math.round(size * 0.28), borderColor: colors.border },
      ]}
    >
      {/* eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro bundles static assets via require */}
      <Image source={require('../../../assets/icon.png')} style={styles.image} resizeMode="cover" />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
