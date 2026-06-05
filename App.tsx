import React, { useState, useEffect, useRef } from 'react';
import {
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Alert,
  ScrollView,
  Vibration,
  NativeEventEmitter,
  NativeModules,
  Platform,
} from 'react-native';
import ReactNativeHaptic from 'react-native-haptic';
import Voice, { SpeechResultsEvent } from '@react-native-voice/voice';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PermissionsAndroid } from 'react-native';

// ─── Tipos ────────────────────────────────────────────────────────────────────
type Categoria = 'positiva' | 'neutral' | 'negativa';

interface EntradaHistorial {
  pregunta: string;
  respuesta: string;
  fecha: string;
}

// ─── Constantes ───────────────────────────────────────────────────────────────
const RESPUESTAS: Record<Categoria, string[]> = {
  positiva: [
    '✨ Sí, definitivamente',
    '🌟 Sin duda alguna',
    '🎯 Totalmente cierto',
    '💫 Es evidente que sí',
    '⭐ Mejor te digo que sí',
  ],
  neutral: [
    '🤔 Pregunta de nuevo más tarde',
    '🔄 Concéntrate y vuelve a intentar',
    '⚖️ Ni sí ni no por ahora',
    '🌀 No puedo predecirlo ahora',
    '📡 La respuesta es incierta',
  ],
  negativa: [
    '❌ Ni lo sueñes',
    '🚫 Mejor no cuentes con ello',
    '😅 Las perspectivas no son buenas',
    '💀 Muy dudoso',
    '🙅‍♀️ Definitivamente no',
  ],
};

const CATEGORIAS: Categoria[] = ['positiva', 'neutral', 'negativa'];
const SHAKE_THRESHOLD = 2.5;  // g-force threshold
const SHAKE_COOLDOWN  = 1200; // ms entre shakes

// ─── Detección de shake sin RxJS ──────────────────────────────────────────────
// Usa el módulo nativo de acelerómetro a través de NativeModules si está disponible,
// o un polyfill basado en DeviceMotion para evitar la dependencia de react-native-sensors/RxJS
let Accelerometer: {
  addListener: (cb: (data: { x: number; y: number; z: number }) => void) => { remove: () => void };
  setUpdateInterval: (ms: number) => void;
} | null = null;

try {
  // Intentar cargar expo-sensors si el proyecto usa Expo
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  Accelerometer = require('expo-sensors').Accelerometer;
} catch {
  try {
    // Intentar @react-native-community/accelerometer
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('@react-native-community/accelerometer');
    Accelerometer = mod.default ?? mod;
  } catch {
    Accelerometer = null;
  }
}

// ─── Componente principal ─────────────────────────────────────────────────────
const App = (): React.JSX.Element => {
  const [respuesta, setRespuesta]           = useState<string>('🎱 Esperando tu pregunta...');
  const [grabando, setGrabando]             = useState<boolean>(false);
  const [historial, setHistorial]           = useState<EntradaHistorial[]>([]);
  const lastShake                            = useRef<number>(0);

  // ── Obtener respuesta aleatoria ────────────────────────────────────────────
  const obtenerRespuesta = (): void => {
    const categoria     = CATEGORIAS[Math.floor(Math.random() * CATEGORIAS.length)];
    const opciones      = RESPUESTAS[categoria];
    const nuevaRespuesta = opciones[Math.floor(Math.random() * opciones.length)];

    setRespuesta(nuevaRespuesta);

    // Vibración según categoría
    if (categoria === 'positiva') {
      Vibration.vibrate([0, 100, 50, 100]);
    } else if (categoria === 'negativa') {
      Vibration.vibrate([0, 300]);
    } else {
      Vibration.vibrate([0, 100]);
    }

    // Feedback háptico
    try { ReactNativeHaptic.generate('impactMedium'); } catch { /* opcional */ }

    // Guardar en historial
    const nueva: EntradaHistorial = {
      pregunta: 'Última pregunta',
      respuesta: nuevaRespuesta,
      fecha: new Date().toISOString(),
    };
    setHistorial(prev => {
      const next = [nueva, ...prev.slice(0, 9)];
      AsyncStorage.setItem('historial', JSON.stringify(next));
      return next;
    });
  };

  // ── Detección de shake (sin RxJS) ──────────────────────────────────────────
  useEffect(() => {
    if (!Accelerometer) {
      console.warn('Acelerómetro no disponible. Instala expo-sensors o @react-native-community/accelerometer.');
      return;
    }

    Accelerometer.setUpdateInterval(100);

    const sub = Accelerometer.addListener(({ x, y, z }) => {
      const mag = Math.sqrt(x * x + y * y + z * z);
      const now = Date.now();
      if (mag > SHAKE_THRESHOLD && now - lastShake.current > SHAKE_COOLDOWN) {
        lastShake.current = now;
        obtenerRespuesta();
      }
    });

    return () => sub.remove();
  // obtenerRespuesta es estable (no depende de estado externo)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Reconocimiento de voz ──────────────────────────────────────────────────
  useEffect(() => {
    Voice.onSpeechStart   = () => setGrabando(true);
    Voice.onSpeechEnd     = () => setGrabando(false);
    Voice.onSpeechError   = () => setGrabando(false);
    Voice.onSpeechResults = (e: SpeechResultsEvent) => {
      const pregunta = e.value?.[0] ?? '';
      Alert.alert('Pregunta recibida', `"${pregunta}"`, [
        { text: 'OK', onPress: obtenerRespuesta },
      ]);
    };

    return () => {
      Voice.destroy().then(Voice.removeAllListeners);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Cargar historial al inicio ─────────────────────────────────────────────
  useEffect(() => {
    AsyncStorage.getItem('historial').then(data => {
      if (data) {
        try { setHistorial(JSON.parse(data) as EntradaHistorial[]); } catch { /* ignore */ }
      }
    });
  }, []);

const iniciarGrabacion = async (): Promise<void> => {
  try {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        {
          title: 'Permiso de micrófono',
          message: 'La Magic 8-Ball necesita el micrófono para escuchar tu pregunta',
          buttonPositive: 'Permitir',
          buttonNegative: 'Cancelar',
        }
      );
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        Alert.alert('Permiso denegado', 'Sin micrófono no puedo escucharte 🎤');
        return;
      }
    }
    await Voice.start('es-ES');
  } catch (e) {
    console.error(e);
  }
};

  const limpiarHistorial = (): void => {
    setHistorial([]);
    AsyncStorage.removeItem('historial');
    Alert.alert('Historial borrado');
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <Text style={styles.title}>🔮 Magic 8-Ball Pro</Text>

        <View style={styles.ballContainer}>
          <Text style={styles.respuesta}>{respuesta}</Text>
        </View>

        <View style={styles.buttonRow}>
          <TouchableOpacity style={styles.voiceButton} onPress={iniciarGrabacion}>
            <Text style={styles.buttonText}>
              🎤 {grabando ? 'Escuchando...' : 'Habla tu pregunta'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.shakeButton} onPress={obtenerRespuesta}>
            <Text style={styles.buttonText}>📱 Shakear o tocar</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.subtitle}>✨ También puedes sacudir el celular</Text>

        <View style={styles.historialContainer}>
          <Text style={styles.historialTitle}>📜 Últimas preguntas:</Text>
          {historial.map((item, idx) => (
            <Text key={idx} style={styles.historialItem}>
              {idx + 1}. {item.respuesta}
            </Text>
          ))}
          {historial.length === 0 && (
            <Text style={styles.empty}>Aún no hay preguntas</Text>
          )}
        </View>

        <TouchableOpacity style={styles.clearButton} onPress={limpiarHistorial}>
          <Text style={styles.clearText}>🗑️ Limpiar historial</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

// ─── Estilos ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a2e',
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    paddingVertical: 30,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#fff',
    marginBottom: 30,
    textShadowColor: '#0f3460',
    textShadowOffset: { width: 2, height: 2 },
    textShadowRadius: 5,
  },
  ballContainer: {
    width: 280,
    height: 280,
    backgroundColor: '#16213e',
    borderRadius: 140,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 3,
    borderColor: '#e94560',
    marginBottom: 30,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 5,
    elevation: 8,
  },
  respuesta: {
    fontSize: 18,
    textAlign: 'center',
    color: '#fff',
    paddingHorizontal: 20,
    fontWeight: '600',
  },
  buttonRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '90%',
    marginBottom: 15,
  },
  voiceButton: {
    backgroundColor: '#e94560',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 30,
    marginHorizontal: 5,
    flex: 1,
  },
  shakeButton: {
    backgroundColor: '#533483',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 30,
    marginHorizontal: 5,
    flex: 1,
  },
  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    textAlign: 'center',
  },
  subtitle: {
    color: '#aaa',
    fontSize: 12,
    marginBottom: 25,
  },
  historialContainer: {
    width: '90%',
    backgroundColor: '#0f3460',
    borderRadius: 15,
    padding: 15,
    marginBottom: 20,
  },
  historialTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  historialItem: {
    color: '#ddd',
    fontSize: 14,
    marginVertical: 3,
  },
  empty: {
    color: '#aaa',
    fontStyle: 'italic',
  },
  clearButton: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 20,
    backgroundColor: '#2d2d44',
    borderRadius: 20,
  },
  clearText: {
    color: '#ff6b6b',
  },
});

export default App;
