import MaskedViewNative from '@react-native-masked-view/masked-view';
import type { ComponentType, ReactElement } from 'react';
import type { ViewProps } from 'react-native';

// masked-view 0.3.2's class type is built on `NativeMethods`, which React Native 0.88 no longer exports.
export const MaskedView = MaskedViewNative as unknown as ComponentType<
  ViewProps & { maskElement: ReactElement }
>;
