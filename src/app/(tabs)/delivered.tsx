import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    FlatList,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ParcelCard, type ParcelCardData } from '../../components/parcel-card';
import { PageLoadingSkeleton } from '../../components/page-loading-skeleton';
import { PullToRefreshControl } from '../../components/pull-to-refresh-control';
import { getStoredAgentCity, storeAgentCity } from '../../lib/agent-city-storage';
import { AT_AGENT_STATUS, getLatestTransitDestination } from '../../lib/order-transit';
import { APP_CONTENT_MAX_WIDTH } from '../../lib/responsive-layout';
import {
    getLocalSettlementSelections,
    removeLocalSettlementSelection,
    retainLocalSettlementSelections,
    saveLocalSettlementFee,
    type LocalSettlementSelection,
} from '../../lib/settlement-storage';
import { supabase } from '../../lib/supabase';
import { useAppTheme, useThemeStyles } from '../../lib/theme-provider';
import { updateOrderWithHistory } from '../../lib/update-order-with-history';
import { useTransientNotice } from '../../lib/use-transient-notice';

type DeliveredWay = ParcelCardData & {
  transit?: unknown;
};

const PAGE_SIZE = 30;

function formatAmount(amount: number | string | null) {
  if (amount == null || amount === '') return '-';
  const value = Number(amount);
  return Number.isNaN(value) ? `${amount} ကျပ်` : `${value.toLocaleString()} ကျပ်`;
}

function formatFee(value: number) {
  return `${value.toLocaleString()} ကျပ်`;
}

export default function DeliveredScreen() {
  const { isDark } = useAppTheme();
  const styles = useThemeStyles(baseStyles);
  const [ways, setWays] = useState<DeliveredWay[]>([]);
  const [selections, setSelections] = useState<LocalSettlementSelection[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [agentCity, setAgentCity] = useState<string | null>(null);
  const [updatingWayId, setUpdatingWayId] = useState<string | null>(null);
  const [notice, setNotice] = useTransientNotice();
  const [scannerVisible, setScannerVisible] = useState(false);
  const [feeWay, setFeeWay] = useState<DeliveredWay | null>(null);
  const [feeInput, setFeeInput] = useState('');
  const [feeError, setFeeError] = useState('');
  const [savingFee, setSavingFee] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const scanLocked = useRef(false);
  const loadRequestId = useRef(0);

  const selectionsByWayId = useMemo(
    () => new Map(selections.map((selection) => [selection.wayId, selection])),
    [selections],
  );
  const totalAgentFee = useMemo(
    () => selections.reduce((total, selection) => total + selection.agentFee, 0),
    [selections],
  );
  const loadWays = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (requestId !== loadRequestId.current) return;

      if (!session) {
        router.replace('/login');
        return;
      }

      setUserId(session.user.id);
      const storedSelections = await getLocalSettlementSelections(session.user.id);
      if (requestId !== loadRequestId.current) return;
      setSelections(storedSelections);
      let city = await getStoredAgentCity(session.user.id);
      if (requestId !== loadRequestId.current) return;
      if (!city) {
        const { data: agent, error: agentError } = await supabase
          .from('agents')
          .select('city')
          .eq('user_id', session.user.id)
          .maybeSingle();
        if (agentError) throw agentError;
        if (requestId !== loadRequestId.current) return;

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

      const allWays: DeliveredWay[] = [];
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data, error: queryError } = await supabase
          .from('orders')
          .select('id, item_id, barcode, sender_name, receiver_name, receiver_phone, receiver_address, cod_amount, deli_fee, total_amount, image_url, transit')
          .eq('status', 'Delivered')
          .eq('is_deleted', false)
          .order('id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (queryError) throw queryError;
        if (requestId !== loadRequestId.current) return;

        const page = (data ?? []) as DeliveredWay[];
        allWays.push(...page.filter(
          (way) => getLatestTransitDestination(way.transit) === targetCity,
        ));
        if (page.length < PAGE_SIZE) break;
      }

      const currentSelections = await retainLocalSettlementSelections(
        session.user.id,
        new Set(allWays.map((way) => String(way.id))),
      );
      if (requestId !== loadRequestId.current) return;

      setWays(allWays);
      setSelections(currentSelections);
      setError('');
    } catch (loadError) {
      if (requestId !== loadRequestId.current) return;
      console.error('Could not load city-filtered delivered ways.', loadError);
      setError('Delivered ပါဆယ်စာရင်းကို ရယူ၍မရပါ။ အင်တာနက် သို့မဟုတ် database ခွင့်ပြုချက်ကို စစ်ဆေးပါ။');
    } finally {
      if (requestId === loadRequestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const markUndelivered = useCallback(async (way: DeliveredWay) => {
    if (!agentCity || updatingWayId) return;

    setUpdatingWayId(String(way.id));
    setNotice('');
    try {
      const { data: currentWay, error: validationError } = await supabase
        .from('orders')
        .select('status, transit')
        .eq('id', way.id)
        .eq('is_deleted', false)
        .maybeSingle();
      if (validationError) throw validationError;
      if (!currentWay || currentWay.status !== 'Delivered') {
        throw new Error('Way status သည် Delivered မဟုတ်တော့ပါ။ စာရင်းကို ပြန်စစ်ပါ။');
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
        expectedStatus: 'Delivered',
        changes: { status: AT_AGENT_STATUS },
        action: 'Order Updated',
        note: `Status: Delivered → ${AT_AGENT_STATUS}`,
        status: AT_AGENT_STATUS,
        transitSnapshot,
      });

      setWays((current) => current.filter((item) => item.id !== way.id));
      setNotice('ပါဆယ်၏ Status ကို At-Agent သို့ ပြန်ပြောင်းပြီးပါပြီ။');
      if (userId) {
        try {
          const nextSelections = await removeLocalSettlementSelection(userId, String(way.id));
          setSelections(nextSelections);
        } catch (selectionError) {
          console.error('Could not remove settlement selection after undoing delivery.', selectionError);
          setNotice('Status ကို At-Agent သို့ ပြောင်းပြီးပါပြီ၊ သို့သော် local fee ရွေးချယ်မှုကို ဖယ်ရှား၍မရပါ။');
        }
      }
    } catch (undoError) {
      console.error('Could not undo delivered status.', undoError);
      setNotice(
        undoError instanceof Error
          ? undoError.message
          : 'Undo Delivered လုပ်၍မရပါ။ အော်ဒါအခြေအနေ သို့မဟုတ် အင်တာနက်ကို စစ်ဆေးပါ။',
      );
    } finally {
      setUpdatingWayId(null);
    }
  }, [agentCity, setNotice, updatingWayId, userId]);

  const openFeeEditor = (way: DeliveredWay) => {
    const existing = selectionsByWayId.get(String(way.id));
    setFeeWay(way);
    setFeeInput(existing ? String(existing.agentFee) : '');
    setFeeError('');
  };

  const saveFee = async () => {
    if (!userId || !feeWay || savingFee) return;

    const normalizedFee = feeInput.trim().replace(/,/g, '');
    if (!/^\d+$/.test(normalizedFee)) {
      setFeeError('Agent fee ကို 0 သို့မဟုတ် အပေါင်း ကျပ်ပြည့်ကိန်းဖြင့် ထည့်ပါ။');
      return;
    }

    const agentFee = Number(normalizedFee);
    if (!Number.isSafeInteger(agentFee)) {
      setFeeError('Agent fee ပမာဏ မမှန်ပါ။');
      return;
    }

    setSavingFee(true);
    setFeeError('');
    try {
      const nextSelections = await saveLocalSettlementFee(userId, String(feeWay.id), agentFee);
      setSelections(nextSelections);
      setFeeWay(null);
      setNotice('Agent fee ကို ဒီ device မှာ သိမ်းပြီးပါပြီ။');
    } catch (saveError) {
      console.error('Could not save local agent fee.', saveError);
      setFeeError('Agent fee ကို local မှာ သိမ်း၍မရပါ။ ထပ်ကြိုးစားပါ။');
    } finally {
      setSavingFee(false);
    }
  };

  const removeSelection = async () => {
    if (!userId || !feeWay || savingFee) return;

    setSavingFee(true);
    setFeeError('');
    try {
      const nextSelections = await removeLocalSettlementSelection(userId, String(feeWay.id));
      setSelections(nextSelections);
      setFeeWay(null);
      setNotice('ရွေးထားသော အထုတ်ကို ဖယ်ရှားပြီးပါပြီ။');
    } catch (removeError) {
      console.error('Could not remove local settlement selection.', removeError);
      setFeeError('ရွေးထားသော အထုတ်ကို ဖယ်ရှား၍မရပါ။ ထပ်ကြိုးစားပါ။');
    } finally {
      setSavingFee(false);
    }
  };

  const openScanner = useCallback(async () => {
    setNotice('');
    try {
      const permission = cameraPermission?.granted
        ? cameraPermission
        : await requestCameraPermission();
      if (!permission.granted) {
        setNotice('Barcode scan ဖတ်ရန် Camera ခွင့်ပြုချက် လိုအပ်ပါသည်။');
        return;
      }
      setScannerVisible(true);
    } catch (permissionError) {
      console.error('Could not request camera permission for Delivered scan.', permissionError);
      setNotice('Camera ကို ဖွင့်၍မရပါ။ ခွင့်ပြုချက်ကို စစ်ဆေးပါ။');
    }
  }, [cameraPermission, requestCameraPermission, setNotice]);

  const handleBarcodeScanned = useCallback(({ data }: BarcodeScanningResult) => {
    if (scanLocked.current) return;
    const value = data.trim();
    if (!value) return;

    scanLocked.current = true;
    setScannerVisible(false);
    setSearch(value);
    const match = ways.find((way) =>
      [way.id, way.item_id, way.barcode].some(
        (identifier) => identifier != null && String(identifier).trim().toLowerCase() === value.toLowerCase(),
      ),
    );
    setNotice(
      match
        ? `Item ${match.item_id ?? match.id} ကို ရှာတွေ့ပါသည်။ Agent fee ထည့်နိုင်ပါသည်။`
        : 'ဖတ်လိုက်သော barcode နှင့် ကိုက်ညီသည့် Delivered အထုတ် မတွေ့ပါ။',
    );
    scanLocked.current = false;
  }, [setNotice, ways]);

  useFocusEffect(
    useCallback(() => {
      void loadWays();
      return () => {
        loadRequestId.current += 1;
      };
    }, [loadWays]),
  );

  const totalAmount = useMemo(() => ways.reduce((total, way) => {
    const amount = Number(way.total_amount);
    return total + (Number.isFinite(amount) ? amount : 0);
  }, 0), [ways]);

  const filteredWays = ways.filter((way) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return [
      way.id,
      way.item_id,
      way.barcode,
      way.sender_name,
      way.receiver_name,
      way.receiver_phone,
      way.receiver_address,
    ].some((value) => value != null && String(value).toLowerCase().includes(query));
  });

  const renderWay = ({ item }: { item: DeliveredWay }) => {
    const selection = selectionsByWayId.get(String(item.id));
    return (
      <ParcelCard
        parcel={item}
        badge={
          selection ? (
            <View style={[styles.feeBadge, isDark && styles.feeBadgeDark]}>
              <Text style={[styles.feeBadgeText, isDark && styles.feeBadgeTextDark]} numberOfLines={1}>
                Fee {formatFee(selection.agentFee)}
              </Text>
            </View>
          ) : null
        }
        action={
          <View style={styles.cardActions}>
            <TouchableOpacity
              style={[styles.feeButton, selection && styles.selectedFeeButton]}
              onPress={() => openFeeEditor(item)}
              accessibilityRole="button"
              accessibilityLabel={selection ? 'Agent fee ပြင်ရန်' : 'အထုတ်ရွေးပြီး agent fee ထည့်ရန်'}
            >
              <Ionicons
                name={selection ? 'checkmark-circle-outline' : 'add-circle-outline'}
                size={14}
                color="#ffffff"
              />
              <Text style={styles.buttonText} numberOfLines={1}>
                {selection ? 'Fee ပြင်ရန်' : 'ရွေးရန်'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.undeliveredButton, updatingWayId !== null && styles.buttonDisabled]}
              onPress={() => { void markUndelivered(item); }}
              disabled={updatingWayId !== null}
              accessibilityRole="button"
              accessibilityLabel="Delivered မှ At-Agent သို့ ပြန်ပြောင်းရန်"
            >
              {updatingWayId === String(item.id) ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Ionicons name="return-up-back-outline" size={14} color="#ffffff" />
              )}
              <Text style={styles.buttonText} numberOfLines={1}>Undo</Text>
            </TouchableOpacity>
          </View>
        }
      />
    );
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.container}>
      <View style={styles.header}>
        <View style={styles.titleContainer}>
          <Text style={styles.headerTitle} numberOfLines={1}>Delivered Ways</Text>
          {!loading && <Text style={styles.count}>{ways.length}</Text>}
        </View>
        <TouchableOpacity
          style={styles.scanButton}
          onPress={() => { void openScanner(); }}
          disabled={loading || !agentCity}
          accessibilityRole="button"
          accessibilityLabel="Barcode scan ဖတ်ရန်"
        >
          <Ionicons name="barcode-outline" size={20} color="#f97316" />
        </TouchableOpacity>
      </View>
      {!loading && !error && (
        <View style={styles.summary}>
          <View style={styles.summaryIcon}>
            <Ionicons name="cash-outline" size={22} color="#15803d" />
          </View>
          <View style={styles.summaryDetails}>
            <Text style={styles.summaryLabel}>Total Amount</Text>
            <Text style={styles.summaryAmount}>{formatAmount(totalAmount)}</Text>
          </View>
        </View>
      )}
      {!loading && !error ? (
        selections.length > 0 ? (
        <View style={styles.settlementStrip}>
          <View style={styles.settlementDetails}>
            <Text style={styles.settlementCount}>{selections.length} ခု ရွေးထားသည်</Text>
            <Text style={styles.settlementFee} numberOfLines={1}>
              Agent fee {formatFee(totalAgentFee)}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.nextButton}
            onPress={() => router.push('/settlement-summary')}
            accessibilityRole="button"
            accessibilityLabel="ရွေးထားသော အထုတ်များ၏ စုစည်းစာမျက်နှာသို့ သွားရန်"
          >
            <Text style={styles.nextButtonText}>ငွေရှင်းရန်</Text>
            <Ionicons name="arrow-forward" size={16} color="#ffffff" />
          </TouchableOpacity>
        </View>
        ) : null
      ) : null}
      {!loading && !error && (
        <View style={styles.searchContainer}>
          <Ionicons name="search-outline" size={19} color={isDark ? '#94a3b8' : '#64748b'} />
          <TextInput
            style={styles.searchInput}
            value={search}
            onChangeText={setSearch}
            placeholder="ID၊ barcode၊ အမည်၊ ဖုန်းနံပါတ်ဖြင့် ရှာရန်"
            placeholderTextColor={isDark ? '#64748b' : '#94a3b8'}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Delivered ပါဆယ်ရှာရန်"
          />
          {!!search && (
            <TouchableOpacity onPress={() => setSearch('')} accessibilityRole="button" accessibilityLabel="ရှာဖွေမှုဖျက်ရန်">
              <Ionicons name="close-circle" size={20} color={isDark ? '#94a3b8' : '#64748b'} />
            </TouchableOpacity>
          )}
        </View>
      )}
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
              {ways.length
                ? 'ရှာဖွေမှုနှင့် ကိုက်ညီသော way မရှိပါ။'
                : agentCity
                  ? `သင့် city (${agentCity}) သို့ နောက်ဆုံး transit လုပ်ထားသော Delivered way မရှိသေးပါ။`
                  : 'Delivered ဖြစ်နေသော ပါဆယ်မရှိပါ။'}
            </Text>
          }
        />
      )}
      <Modal
        visible={feeWay !== null}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!savingFee) setFeeWay(null); }}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
        >
          <ScrollView
            style={styles.feeModalScroll}
            contentContainerStyle={styles.feeModalScrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.feeModal}>
              <Text style={styles.modalTitle}>
                {selectionsByWayId.has(String(feeWay?.id)) ? 'Agent fee ပြင်ရန်' : 'Agent fee ထည့်ရန်'}
              </Text>
              {feeWay ? (
                <Text style={styles.modalWayId}>
                  Item ID: {feeWay.item_id ?? feeWay.id}
                </Text>
              ) : null}
              <TextInput
                style={styles.feeInput}
                value={feeInput}
                onChangeText={setFeeInput}
                placeholder="Agent fee (ကျပ်)"
                placeholderTextColor={isDark ? '#64748b' : '#94a3b8'}
                keyboardType="numeric"
                returnKeyType="done"
                accessibilityLabel="Agent fee ပမာဏ"
              />
              <Text style={styles.localNote}>ဒီ fee ကို ဒီ device မှာသာ သိမ်းပါမည်။</Text>
              {!!feeError ? <Text style={styles.feeError}>{feeError}</Text> : null}
              {feeWay && selectionsByWayId.has(String(feeWay.id)) ? (
                <TouchableOpacity
                  style={styles.removeButton}
                  onPress={() => { void removeSelection(); }}
                  disabled={savingFee}
                  accessibilityRole="button"
                >
                  <Text style={styles.removeButtonText}>ရွေးထားမှုကို ဖယ်ရှားရန်</Text>
                </TouchableOpacity>
              ) : null}
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.cancelButton}
                  onPress={() => setFeeWay(null)}
                  disabled={savingFee}
                  accessibilityRole="button"
                >
                  <Text style={styles.cancelButtonText}>မလုပ်တော့ပါ</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.saveButton, savingFee && styles.buttonDisabled]}
                  onPress={() => { void saveFee(); }}
                  disabled={savingFee}
                  accessibilityRole="button"
                >
                  {savingFee ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Text style={styles.saveButtonText}>
                      {selectionsByWayId.has(String(feeWay?.id)) ? 'ပြင်ပြီးသိမ်းရန်' : 'ရွေးပြီးသိမ်းရန်'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={scannerVisible}
        animationType="slide"
        onRequestClose={() => setScannerVisible(false)}
      >
        <View style={styles.scannerContainer}>
          {scannerVisible ? (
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
          ) : null}
          <SafeAreaView style={styles.scannerOverlay}>
            <View style={styles.scannerHeader}>
              <Text style={styles.scannerTitle}>QR / Barcode Scan</Text>
              <TouchableOpacity
                onPress={() => setScannerVisible(false)}
                accessibilityRole="button"
                accessibilityLabel="ပိတ်ရန်"
              >
                <Ionicons name="close-circle" size={32} color="#ffffff" />
              </TouchableOpacity>
            </View>
            <View style={styles.scanFrame} />
            <Text style={styles.scannerHint}>QR သို့ Barcode ကို ဘောင်အတွင်းထားပြီး ဖတ်ပါ</Text>
          </SafeAreaView>
        </View>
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
  scanButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#ffedd5',
  },
  count: {
    minWidth: 28,
    paddingHorizontal: 8,
    paddingVertical: 4,
    overflow: 'hidden',
    borderRadius: 12,
    backgroundColor: '#dcfce7',
    color: '#15803d',
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
  },
  summary: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 10,
    backgroundColor: '#f0fdf4',
  },
  summaryIcon: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 17,
    backgroundColor: '#dcfce7',
  },
  summaryDetails: {
    flex: 1,
    marginLeft: 10,
  },
  summaryLabel: {
    color: '#475569',
    fontSize: 12,
  },
  summaryAmount: {
    marginTop: 1,
    color: '#15803d',
    fontSize: 17,
    fontWeight: '700',
  },
  searchContainer: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 2,
    paddingHorizontal: 12,
    minHeight: 44,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    backgroundColor: '#ffffff',
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0f172a',
  },
  notice: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    marginTop: 8,
    color: '#c2410c',
    fontSize: 13,
    textAlign: 'center',
  },
  list: { flex: 1, minHeight: 0 },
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
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#f97316',
  },
  retryText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  feeButton: {
    width: 88,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 2,
    backgroundColor: '#16a34a',
  },
  selectedFeeButton: {
    backgroundColor: '#208AEF',
  },
  feeBadge: {
    maxWidth: '100%',
    minWidth: 0,
    flexShrink: 1,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 2,
    backgroundColor: '#e8f5e8',
  },
  feeBadgeDark: {
    backgroundColor: '#2d4d36',
  },
  feeBadgeText: {
    color: '#107c10',
    fontSize: 9,
    fontWeight: '700',
  },
  feeBadgeTextDark: {
    color: '#a3d9a5',
  },
  undeliveredButton: {
    width: 76,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderRadius: 2,
    backgroundColor: '#f97316',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#ffffff',
    flexShrink: 1,
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
  },
  settlementStrip: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#fed7aa',
    borderRadius: 8,
    backgroundColor: '#fff7ed',
  },
  settlementDetails: { flex: 1, minWidth: 0 },
  settlementCount: { color: '#0f172a', fontSize: 12, fontWeight: '700' },
  settlementFee: { marginTop: 2, color: '#15803d', fontSize: 11, fontWeight: '700' },
  nextButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#f97316',
  },
  nextButtonText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    padding: 20,
    backgroundColor: '#0f172a99',
  },
  feeModalScroll: { width: '100%', flex: 1 },
  feeModalScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 12,
  },
  feeModal: {
    width: '100%',
    maxWidth: 420,
    padding: 20,
    borderRadius: 16,
    backgroundColor: '#ffffff',
  },
  modalTitle: { color: '#0f172a', fontSize: 18, fontWeight: '700' },
  modalWayId: { marginTop: 6, color: '#64748b', fontSize: 13 },
  feeInput: {
    minHeight: 48,
    marginTop: 16,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    backgroundColor: '#f8fafc',
    color: '#0f172a',
    fontSize: 16,
  },
  localNote: { marginTop: 8, color: '#64748b', fontSize: 12 },
  feeError: { marginTop: 8, color: '#dc2626', fontSize: 12 },
  removeButton: { alignSelf: 'flex-start', marginTop: 14, paddingVertical: 6 },
  removeButtonText: { color: '#dc2626', fontSize: 13, fontWeight: '600' },
  modalActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 16,
  },
  cancelButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 12 },
  cancelButtonText: { color: '#64748b', fontSize: 13, fontWeight: '600' },
  saveButton: {
    minHeight: 42,
    minWidth: 116,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: '#f97316',
  },
  saveButtonText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  scannerContainer: { flex: 1, backgroundColor: '#000000' },
  scannerOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  scannerHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 20,
  },
  scannerTitle: { color: '#ffffff', fontSize: 18, fontWeight: '700' },
  scanFrame: {
    width: '78%',
    maxWidth: 300,
    maxHeight: 300,
    aspectRatio: 1,
    borderWidth: 3,
    borderColor: '#ffffff',
    borderRadius: 16,
  },
  scannerHint: {
    width: '100%',
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#00000099',
    color: '#ffffff',
    fontSize: 14,
    textAlign: 'center',
  },
});
