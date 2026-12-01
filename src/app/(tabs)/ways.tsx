import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PageLoadingSkeleton } from '../../components/page-loading-skeleton';
import { ParcelCard, type ParcelCardData } from '../../components/parcel-card';
import { PullToRefreshControl } from '../../components/pull-to-refresh-control';
import { getStoredAgentCity, storeAgentCity } from '../../lib/agent-city-storage';
import { AT_AGENT_STATUS, getLatestTransitDestination } from '../../lib/order-transit';
import { APP_CONTENT_MAX_WIDTH } from '../../lib/responsive-layout';
import { supabase } from '../../lib/supabase';
import { useAppTheme, useThemeStyles } from '../../lib/theme-provider';
import { updateOrderWithHistory } from '../../lib/update-order-with-history';
import { useTransientNotice } from '../../lib/use-transient-notice';

type Way = ParcelCardData & {
  status?: string | null;
  transit?: unknown;
};

const PAGE_SIZE = 30;

function formatAmount(amount: number | string | null) {
  if (amount == null || amount === '') return '-';
  const value = Number(amount);
  return Number.isNaN(value) ? `${amount} ကျပ်` : `${value.toLocaleString()} ကျပ်`;
}

export default function WaysScreen() {
  const { isDark } = useAppTheme();
  const styles = useThemeStyles(baseStyles);
  const params = useLocalSearchParams<{ autoScan?: string }>();
  const [ways, setWays] = useState<Way[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [agentCity, setAgentCity] = useState<string | null>(null);
  const [notice, setNotice] = useTransientNotice();
  const [loadingMore, setLoadingMore] = useState(false);
  const [paginationError, setPaginationError] = useState('');
  const loadRequestId = useRef(0);

  // Barcode scanner states
  const [scannerVisible, setScannerVisible] = useState(false);
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [scannedWay, setScannedWay] = useState<Way | null>(null);
  const [scanLookupLoading, setScanLookupLoading] = useState(false);
  const [scanMessage, setScanMessage] = useState('');
  const scanLocked = useRef(false);

  const filteredWays = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ways;
    return ways.filter((item) =>
      [
        item.id,
        item.item_id,
        item.barcode,
        item.receiver_name,
        item.receiver_phone,
        item.receiver_address,
        item.sender_name,
      ].some((field) => field != null && String(field).toLowerCase().includes(q))
    );
  }, [search, ways]);

  const [deliveringOrderId, setDeliveringOrderId] = useState<string | null>(null);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const loadWays = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    let firstPageLoaded = false;

    try {
      setPaginationError('');
      setLoadingMore(false);
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;

      if (!session) {
        router.replace('/login');
        return;
      }

      let city = await getStoredAgentCity(session.user.id);
      if (!city) {
        const { data: agent, error: agentError } = await supabase
          .from('agents')
          .select('city')
          .eq('user_id', session.user.id)
          .maybeSingle();
        if (agentError) throw agentError;

        city = typeof agent?.city === 'string' ? agent.city.trim() || null : null;
        if (city) await storeAgentCity(session.user.id, city);
      }

      if (!city) {
        setWays([]);
        setAgentCity(null);
        setError('Agent account-д city тохируулаагүй байна. Админтай холбогдоно уу။');
        return;
      }
      const targetCity = city.trim().toUpperCase();
      setAgentCity(targetCity);

      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error: queryError } = await supabase
          .from('orders')
          .select('id, item_id, barcode, sender_name, receiver_name, receiver_phone, receiver_address, cod_amount, deli_fee, total_amount, image_url, status, transit')
          .eq('status', AT_AGENT_STATUS)
          .eq('is_deleted', false)
          .order('id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (queryError) throw queryError;

        const page = ((data ?? []) as Way[]).filter(
          (way) => getLatestTransitDestination(way.transit) === targetCity,
        );
        const hasMorePages = (data?.length ?? 0) === PAGE_SIZE;
        if (requestId !== loadRequestId.current) return;

        if (offset === 0) {
          setWays(page);
          setError('');
          setLoading(false);
          setRefreshing(false);
          firstPageLoaded = true;
          if (hasMorePages) setLoadingMore(true);
        } else {
          setWays((current) => [...current, ...page]);
        }

        if (!hasMorePages) break;
      }
    } catch (loadError) {
      console.error('Could not load city-filtered At-Agent ways.', loadError);
      if (requestId !== loadRequestId.current) return;
      if (firstPageLoaded) {
        setPaginationError('Way စာရင်းအပြည့်အစုံကို ရယူ၍မရပါ။ အင်တာနက်ကိုစစ်ပြီး ထပ်ကြိုးစားပါ။');
      } else {
        setError('Way စာရင်းကို ရယူ၍မရပါ။ အင်တာနက် သို့မဟုတ် database ခွင့်ပြုချက်ကို စစ်ဆေးပါ။');
      }
    } finally {
      if (requestId === loadRequestId.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadWays();
      return () => {
        loadRequestId.current += 1;
      };
    }, [loadWays]),
  );

  const markWayDelivered = useCallback(async (way: Way) => {
    if (deliveringOrderId) return;

    setDeliveringOrderId(String(way.id));
    setNotice('');
    try {
      if (!agentCity) throw new Error('Agent city မရှိပါ။ Way စာရင်းကို ပြန်လည်ရယူပါ။');

      const { data: currentWay, error: validationError } = await supabase
        .from('orders')
        .select('status, transit')
        .eq('id', way.id)
        .eq('is_deleted', false)
        .maybeSingle();
      if (validationError) throw validationError;
      if (!currentWay || currentWay.status !== AT_AGENT_STATUS) {
        throw new Error('Way status သည် At-Agent မဟုတ်တော့ပါ။ စာရင်းကို ပြန်စစ်ပါ။');
      }

      const transitSnapshot = JSON.stringify(currentWay.transit);
      if (
        transitSnapshot === undefined ||
        getLatestTransitDestination(currentWay.transit) !== agentCity
      ) {
        throw new Error('Way ၏ နောက်ဆုံး transit city သည် သင့် city နှင့် မကိုက်ညီတော့ပါ။');
      }

      await updateOrderWithHistory({
        orderId: way.id,
        expectedStatus: AT_AGENT_STATUS,
        changes: { status: 'Delivered' },
        action: 'Delivery Completed',
        note: `Status: ${AT_AGENT_STATUS} → Delivered`,
        status: 'Delivered',
        transitSnapshot,
      });

      setWays((current) => current.filter((item) => item.id !== way.id));
      setScannedWay((current) => (current?.id === way.id ? null : current));
      setNotice(`Item ID ${way.item_id ?? '-'} ကို Delivered အဖြစ် ပြောင်းလဲပြီးပါပြီ။`);
    } catch (deliveryError) {
      console.error('Could not mark way as delivered.', deliveryError);
      const message = deliveryError instanceof Error
        ? deliveryError.message
        : 'Delivered အဖြစ် ပြောင်း၍မရပါ။ အင်တာနက် သို့မဟုတ် database ခွင့်ပြုချက်ကို စစ်ဆေးပါ။';
      if (Platform.OS === 'web') {
        window.alert(message);
      } else {
        Alert.alert('အမှား', message);
      }
    } finally {
      setDeliveringOrderId(null);
    }
  }, [agentCity, deliveringOrderId, setNotice]);

  const confirmDelivery = useCallback((way: Way) => {
    if (deliveringOrderId) return;

    const title = 'Delivered အဖြစ် ပြောင်းမည်လား?';
    const message = `Item ID ${way.item_id ?? '-'} ကို Delivered အဖြစ် ပြောင်းလဲပါမည်။`;
    const confirm = () => { void markWayDelivered(way); };

    if (Platform.OS === 'web') {
      if (window.confirm(`${title}\n\n${message}`)) confirm();
      return;
    }

    Alert.alert(title, message, [
      { text: 'မလုပ်ပါ', style: 'cancel' },
      { text: 'ပြောင်းမည်', onPress: confirm },
    ]);
  }, [deliveringOrderId, markWayDelivered]);

  const handleBarcodeScanned = useCallback(async ({ data }: BarcodeScanningResult) => {
    if (scanLocked.current) return;
    const value = data.trim();
    if (!value) return;

    scanLocked.current = true;
    setScannerVisible(false);
    setScanResult(value);
    setScannedWay(null);
    setScanMessage('');
    setScanLookupLoading(true);

    try {
      const normalizedValue = value.toLowerCase();
      // First check in loaded ways
      const localMatch = ways.find((way) =>
        [way.item_id, way.barcode, way.id].some((identifier) =>
          identifier != null && String(identifier).trim().toLowerCase() === normalizedValue,
        ),
      );

      if (localMatch) {
        setScannedWay(localMatch);
        return;
      }

      // If not loaded, look up an At-Agent order whose latest transit destination is this city.
      if (agentCity) {
        const columns = 'id, item_id, barcode, sender_name, receiver_name, receiver_phone, receiver_address, cod_amount, deli_fee, total_amount, image_url, status, transit';
        const lookup = async (column: 'item_id' | 'barcode' | 'id') => {
          const { data: order, error: lookupError } = await supabase
            .from('orders')
            .select(columns)
            .eq('status', AT_AGENT_STATUS)
            .eq('is_deleted', false)
            .eq(column, value)
            .limit(1)
            .maybeSingle();
          if (lookupError) return null;
          const way = order as Way | null;
          return way && getLatestTransitDestination(way.transit) === agentCity ? way : null;
        };

        const dbMatch = (await lookup('item_id')) ?? (await lookup('barcode')) ?? (await lookup('id'));
        if (dbMatch) {
          setScannedWay(dbMatch);
          return;
        }
      }

      setScanMessage('ဒီ item_id သို့မဟုတ် barcode နဲ့ကိုက်ပြီး သင့် city သို့ နောက်ဆုံး transit လုပ်ထားသော At-Agent way မတွေ့ပါ။');
    } catch {
      setScanMessage('Scan result ကို ရှာမရပါ။ item_id/barcode column နှင့် အင်တာနက်ကို စစ်ဆေးပါ။');
    } finally {
      setScanLookupLoading(false);
      scanLocked.current = false;
    }
  }, [agentCity, ways]);

  const openScanner = useCallback(async () => {
    setNotice('');
    setScanResult(null);
    setScannedWay(null);
    setScanMessage('');

    try {
      const permission = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();

      if (!permission.granted) {
        Alert.alert('Camera ခွင့်ပြုချက် လိုအပ်ပါသည်', 'QR/Barcode ဖတ်ရန် Camera ခွင့်ပြုချက် ပေးရန်လိုအပ်ပါသည်။');
        return;
      }
      setScannerVisible(true);
    } catch {
      Alert.alert('အမှား', 'Camera ကို ဖွင့်၍မရပါ။ ခွင့်ပြုချက်ကို စစ်ဆေးပါ။');
    }
  }, [cameraPermission, requestCameraPermission, setNotice]);

  const closeScanner = useCallback(() => {
    setScannerVisible(false);
    setScanResult(null);
    setScannedWay(null);
    setScanMessage('');
    setScanLookupLoading(false);
  }, []);

  useEffect(() => {
    if (params.autoScan === '1') {
      void openScanner();
      router.setParams({ autoScan: undefined });
    }
  }, [params.autoScan, openScanner]);

  const renderWay = ({ item, index }: { item: Way; index?: number }) => (
    <ParcelCard
      parcel={item}
      imagePriority={index !== undefined && index < 3 ? 'high' : 'normal'}
      action={
        <TouchableOpacity
          style={[styles.deliverButton, deliveringOrderId && styles.buttonDisabled]}
          onPress={() => confirmDelivery(item)}
          disabled={!!deliveringOrderId}
          accessibilityRole="button"
          accessibilityLabel="Delivered ပြုလုပ်ရန်"
        >
          {deliveringOrderId === String(item.id)
            ? <ActivityIndicator size="small" color="#ffffff" />
            : <Ionicons name="checkmark" size={15} color="#ffffff" />}
          <Text style={styles.deliverButtonText}>
            {deliveringOrderId === String(item.id) ? 'ပြောင်းနေသည်...' : 'Delivered'}
          </Text>
        </TouchableOpacity>
      }
    />
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
      <View style={styles.header}>
        <View style={styles.titleContainer}>
          <Text style={styles.headerTitle} numberOfLines={1}>Accepted Ways</Text>
          {!loading && <Text style={styles.count}>{ways.length}</Text>}
        </View>
        <View style={styles.headerRightActions}>
          <TouchableOpacity
            style={styles.pendingButton}
            onPress={() => router.push('/pending-ways')}
            accessibilityRole="button"
          >
            <Ionicons name="time-outline" size={18} color="#f97316" />
            <Text style={styles.pendingButtonText}>Pending</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.scanButton}
            onPress={() => { void openScanner(); }}
            accessibilityRole="button"
            accessibilityLabel="Barcode Scan"
          >
            <Ionicons name="barcode-outline" size={20} color="#f97316" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Search Bar */}
      <View style={styles.searchContainer}>
        <Ionicons name="search-outline" size={19} color={isDark ? '#94a3b8' : '#64748b'} />
        <TextInput
          style={styles.searchInput}
          placeholder="Way ID, Barcode, အမည်, ဖုန်းဖြင့် ရှာရန်..."
          placeholderTextColor={isDark ? '#64748b' : '#94a3b8'}
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
        />
        {search.length > 0 && (
          <TouchableOpacity onPress={() => setSearch('')} accessibilityRole="button" accessibilityLabel="ရှာဖွေမှု ဖျက်မည်">
            <Ionicons name="close-circle" size={18} color={isDark ? '#94a3b8' : '#64748b'} />
          </TouchableOpacity>
        )}
      </View>

      {!!notice && <Text style={styles.notice}>{notice}</Text>}
      {loading ? (
        <PageLoadingSkeleton isDark={isDark} />
      ) : error ? (
        <View style={styles.stateContainer}>
          <Text style={styles.stateText}>{error}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={() => { setLoading(true); void loadWays(); }}>
            <Text style={styles.retryText}>ပြန်ကြိုးစားမည်</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          style={styles.list}
          data={filteredWays}
          renderItem={renderWay}
          keyExtractor={(item) => String(item.id)}
          initialNumToRender={3}
          maxToRenderPerBatch={4}
          windowSize={5}
          contentContainerStyle={filteredWays.length ? styles.content : styles.emptyContent}
          refreshControl={
            <PullToRefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); void loadWays(); }}
              tintColor="#f97316"
            />
          }
          ListEmptyComponent={
            <Text style={styles.stateText}>
              {search.trim()
                ? loadingMore
                  ? 'Way စာရင်းကို ဆက်လက်ရှာဖွေနေပါသည်...'
                  : 'ရှာဖွေမှုနှင့် ကိုက်ညီသော way မတွေ့ပါ။'
                : agentCity
                  ? `သင့် city (${agentCity}) သို့ နောက်ဆုံး transit လုပ်ထားသော At-Agent way မရှိသေးပါ။`
                  : 'ပြသနိုင်သော way မရှိပါ။'}
            </Text>
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.paginationFooter}>
                <ActivityIndicator size="small" color="#f97316" />
                <Text style={styles.paginationText}>Way စာရင်းကို ဆက်လက်ရယူနေပါသည်...</Text>
              </View>
            ) : paginationError ? (
              <TouchableOpacity
                style={styles.paginationFooter}
                onPress={() => { void loadWays(); }}
                accessibilityRole="button"
              >
                <Text style={styles.paginationError}>{paginationError} ထပ်ကြိုးစားရန်</Text>
              </TouchableOpacity>
            ) : undefined
          }
        />
      )}

      {/* Barcode / QR Scanner Modal */}
      <Modal
        visible={scannerVisible || scanResult !== null}
        animationType="slide"
        onRequestClose={closeScanner}
      >
        {scannerVisible ? (
          <View style={styles.scannerContainer}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{
                barcodeTypes: [
                  'qr',
                  'code128',
                  'code39',
                  'code93',
                  'ean13',
                  'ean8',
                  'upc_a',
                  'upc_e',
                  'itf14',
                  'codabar',
                  'pdf417',
                  'aztec',
                  'datamatrix',
                ],
              }}
              onBarcodeScanned={handleBarcodeScanned}
            />
            <SafeAreaView style={styles.scannerOverlay}>
              <View style={styles.scannerHeader}>
                <Text style={styles.scannerTitle}>QR / Barcode Scan</Text>
                <TouchableOpacity onPress={closeScanner} accessibilityRole="button" accessibilityLabel="ပိတ်ရန်">
                  <Ionicons name="close-circle" size={32} color="#ffffff" />
                </TouchableOpacity>
              </View>
              <View style={styles.scanFrame} />
              <Text style={styles.scannerHint}>QR သို့ Barcode ကို ဘောင်အတွင်းထားပြီး ဖတ်ပါ</Text>
            </SafeAreaView>
          </View>
        ) : (
          <SafeAreaView style={styles.scanResultContainer}>
            <View style={styles.scanResultHeader}>
              <Text style={styles.scanResultTitle}>Scan Result</Text>
              <TouchableOpacity onPress={closeScanner} accessibilityRole="button" accessibilityLabel="ပိတ်ရန်">
                <Ionicons name="close" size={26} color="#0f172a" />
              </TouchableOpacity>
            </View>
            <Text style={styles.scanCode} numberOfLines={2}>Barcode: {scanResult}</Text>
            {scanLookupLoading ? (
              <View style={styles.stateContainer}>
                <ActivityIndicator size="large" color="#0284c7" />
                <Text style={styles.stateText}>ပါဆယ်အချက်အလက်ကို ရှာနေပါသည်...</Text>
              </View>
            ) : scannedWay ? (
              <FlatList
                data={[scannedWay]}
                renderItem={renderWay}
                keyExtractor={(item) => String(item.id)}
                contentContainerStyle={styles.scanMatchContent}
              />
            ) : (
              <View style={styles.stateContainer}>
                <Text style={styles.stateText}>{scanMessage}</Text>
                <TouchableOpacity style={styles.retryButton} onPress={() => { void openScanner(); }}>
                  <Text style={styles.retryText}>ထပ် Scan ဖတ်မည်</Text>
                </TouchableOpacity>
              </View>
            )}
          </SafeAreaView>
        )}
      </Modal>

    </SafeAreaView>
  );
}

const baseStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  header: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  titleContainer: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#0f172a',
    flexShrink: 1,
    minWidth: 0,
  },
  count: {
    minWidth: 28,
    paddingHorizontal: 8,
    paddingVertical: 4,
    overflow: 'hidden',
    borderRadius: 12,
    backgroundColor: '#ffedd5',
    color: '#c2410c',
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
  },
  headerRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  pendingButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffedd5',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 20,
  },
  pendingButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#ea580c',
    marginLeft: 4,
  },
  scanButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#ffedd5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchContainer: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 6,
    paddingHorizontal: 12,
    minHeight: 44,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    backgroundColor: '#ffffff',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 8,
    fontSize: 14,
    color: '#0f172a',
  },
  list: {
    flex: 1,
    minHeight: 0,
  },
  content: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    padding: 12,
    paddingBottom: 24,
  },
  emptyContent: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    paddingBottom: 24,
  },
  stateContainer: {
    flex: 1,
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  stateText: {
    marginTop: 12,
    fontSize: 14,
    color: '#64748b',
    textAlign: 'center',
  },
  paginationFooter: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  paginationText: {
    fontSize: 13,
    color: '#64748b',
  },
  paginationError: {
    fontSize: 13,
    color: '#c2410c',
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#ea580c',
  },
  retryText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  card: {
    flexDirection: 'row',
    marginBottom: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  image: {
    width: 92,
    height: 112,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
  },
  imagePlaceholder: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  details: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  peopleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  person: {
    flex: 1,
    minWidth: 0,
  },
  label: {
    marginBottom: 2,
    fontSize: 11,
    color: '#64748b',
  },
  name: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0f172a',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginBottom: 5,
  },
  infoText: {
    flex: 1,
    fontSize: 12,
    color: '#334155',
  },
  address: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: '#334155',
  },
  amounts: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginTop: 5,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  amountItem: {
    flex: 1,
    minWidth: 0,
  },
  amount: {
    fontSize: 11,
    color: '#334155',
  },
  total: {
    fontSize: 11,
    fontWeight: '700',
    color: '#ea580c',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  statusInfo: {
    flex: 1,
  },
  status: {
    fontSize: 12,
    fontWeight: '600',
    color: '#ea580c',
  },
  deliverButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#16a34a',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 7,
  },
  deliverButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  notice: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 9,
    backgroundColor: '#f0fdf4',
    color: '#166534',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  scannerContainer: {
    flex: 1,
    backgroundColor: '#000000',
  },
  scannerOverlay: {
    flex: 1,
    justifyContent: 'space-between',
    padding: 20,
  },
  scannerHeader: {
    
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scannerTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
  },
  scanFrame: {
    width: 260,
    height: 180,
    alignSelf: 'center',
    borderWidth: 3,
    borderColor: '#ffffff',
    borderRadius: 16,
  },
  scannerHint: {
    color: '#ffffff',
    fontSize: 14,
    textAlign: 'center',
  },
  scanResultContainer: {
    flex: 1,
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    padding: 16,
    backgroundColor: '#f8fafc',
  },
  scanResultHeader: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  scanResultTitle: {
    color: '#0f172a',
    fontSize: 20,
    fontWeight: '700',
  },
  scanCode: {
    marginBottom: 12,
    color: '#334155',
    fontSize: 14,
    textAlign: 'center',
  },
  scanMatchContent: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    paddingBottom: 24,
  },
});