import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Text } from './Typography';
import { useTheme } from '../theme/ThemeContext';

export type AppAlertButton = {
  text: string;
  onPress?: () => void;
  style?: 'default' | 'cancel' | 'destructive';
};

type AppAlertData = {
  id: number;
  title: string;
  message?: string;
  buttons: AppAlertButton[];
};

let presenter: ((alert: AppAlertData) => void) | null = null;
let pendingBeforeMount: AppAlertData[] = [];
let nextAlertId = 0;

export function showAppAlert(title: string, message?: string, buttons?: AppAlertButton[]) {
  const alert: AppAlertData = {
    id: ++nextAlertId,
    title,
    message,
    buttons: buttons?.length ? buttons : [{ text: 'OK' }],
  };
  if (presenter) presenter(alert);
  else pendingBeforeMount.push(alert);
}

export function AppAlertHost() {
  const { theme } = useTheme();
  const [activeAlert, setActiveAlert] = useState<AppAlertData | null>(null);
  const activeRef = useRef<AppAlertData | null>(null);
  const queuedAlerts = useRef<AppAlertData[]>([]);

  const present = useCallback((alert: AppAlertData) => {
    if (activeRef.current) {
      queuedAlerts.current.push(alert);
      return;
    }
    activeRef.current = alert;
    setActiveAlert(alert);
  }, []);

  useEffect(() => {
    presenter = present;
    const pending = pendingBeforeMount;
    pendingBeforeMount = [];
    pending.forEach(present);
    return () => {
      if (presenter === present) presenter = null;
    };
  }, [present]);

  const finish = (button?: AppAlertButton) => {
    const next = queuedAlerts.current.shift() ?? null;
    activeRef.current = next;
    setActiveAlert(next);
    button?.onPress?.();
  };

  const title = activeAlert?.title.toLowerCase() ?? '';
  const isError = /error|failed|could not|unable|unavailable|not updated|not active/.test(title);
  const isSuccess = /saved|added|complete|inbox|success/.test(title);
  const iconName = isError ? 'alert-circle' : isSuccess ? 'checkmark-circle' : 'information-circle';
  const iconColor = isError ? '#C2414B' : isSuccess ? '#23845B' : theme.dark ? '#E879F9' : '#8A4DB0';

  if (!activeAlert) return null;

  const horizontalButtons = activeAlert.buttons.length === 2;

  return (
    <Modal transparent visible animationType="fade" statusBarTranslucent onRequestClose={() => finish()}>
      <View style={{ flex: 1, padding: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(17, 20, 42, 0.58)' }}>
        <Pressable onPress={() => finish()} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} accessibilityLabel="Dismiss alert" />
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 430, maxHeight: '82%', borderRadius: 26, overflow: 'hidden', backgroundColor: theme.dark ? '#151D4A' : '#FFFCFF', borderWidth: 1, borderColor: theme.dark ? '#FFFFFF20' : '#FFFFFF' }}>
          <LinearGradient colors={theme.dark ? ['#1D2A68', '#151D4A'] : ['#FFFFFF', '#FBF2FC']} style={{ paddingHorizontal: 22, paddingTop: 22, paddingBottom: 18 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
              <View style={{ width: 42, height: 42, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: `${iconColor}1A` }}>
                <Ionicons name={iconName} size={23} color={iconColor} />
              </View>
              <Text accessibilityRole="header" style={{ flex: 1, color: theme.text, fontSize: 18, lineHeight: 24, fontWeight: '800', marginLeft: 12 }}>{activeAlert.title}</Text>
            </View>
            {!!activeAlert.message && <Text style={{ color: theme.dark ? '#D7DDF6' : '#505F82', fontSize: 14, lineHeight: 21 }}>{activeAlert.message}</Text>}
          </LinearGradient>

          <ScrollView bounces={false} contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 20 }}>
            <View style={{ flexDirection: horizontalButtons ? 'row' : 'column', gap: 9 }}>
              {activeAlert.buttons.map((button, index) => {
                const destructive = button.style === 'destructive';
                const secondary = button.style === 'cancel';
                const buttonStyle = {
                  flex: horizontalButtons ? 1 : undefined,
                  minHeight: 48,
                  paddingHorizontal: 16,
                  borderRadius: 15,
                  alignItems: 'center' as const,
                  justifyContent: 'center' as const,
                  backgroundColor: destructive ? (theme.dark ? '#572A42' : '#FCE8EC') : secondary ? (theme.dark ? '#FFFFFF12' : '#F0EAF4') : theme.dark ? '#E879F9' : '#1B2B70',
                  borderWidth: secondary ? 1 : 0,
                  borderColor: theme.dark ? '#FFFFFF24' : '#E3D9EA',
                };
                return (
                  <Pressable key={`${activeAlert.id}-${index}`} onPress={() => finish(button)} style={buttonStyle}>
                    <Text style={{ color: destructive ? '#B42335' : secondary ? theme.text : theme.dark ? '#17133E' : '#FFFFFF', fontSize: 14, fontWeight: '800' }}>{button.text}</Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
