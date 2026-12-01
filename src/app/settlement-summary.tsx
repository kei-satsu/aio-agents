import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import { PageLoadingSkeleton } from '../components/page-loading-skeleton';
import { ParcelCard, type ParcelCardData } from '../components/parcel-card';
import { PullToRefreshControl } from '../components/pull-to-refresh-control';
import { getStoredAgentCity, storeAgentCity } from '../lib/agent-city-storage';
import { getLatestTransitDestination } from '../lib/order-transit';
import { APP_CONTENT_MAX_WIDTH } from '../lib/responsive-layout';
import {
  clearLocalSettlementSelections,
  getLocalSettlementSelections,
  removeLocalSettlementSelection,
  saveLocalSettlementFee,
  type LocalSettlementSelection,
} from '../lib/settlement-storage';
import { supabase } from '../lib/supabase';
import { useAppTheme, useThemeStyles } from '../lib/theme-provider';
import { updateOrderWithHistory } from '../lib/update-order-with-history';

type SummaryWay = ParcelCardData & {
  transit?: unknown;
  deliver_date?: string | null;
};

type SummaryRow = {
  way: SummaryWay;
  agentFee: number;
};

type SettlementExportSnapshot = {
  date: string;
  rows: SummaryRow[];
  totalParcelAmount: number;
  totalAgentFee: number;
};

const ORDER_BATCH_SIZE = 50;
const ORDER_COLUMNS =
  'id, item_id, barcode, sender_name, receiver_name, receiver_phone, receiver_address, cod_amount, deli_fee, total_amount, image_url, transit, deliver_date';
const WEEKDAYS = ['တနင်္ဂနွေ', 'တနင်္လာ', 'အင်္ဂါ', 'ဗုဒ္ဓဟူး', 'ကြာသပတေး', 'သောကြာ', 'စနေ'];

function formatAmount(value: number): string {
  return `${value.toLocaleString()} ကျပ်`;
}

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateKey(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function formatDate(date: Date) {
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function escapeHtml(value: string | number | null | undefined) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export default function SettlementSummaryScreen() {
  const { isDark } = useAppTheme();
  const styles = useThemeStyles(baseStyles);
  const [rows, setRows] = useState<SummaryRow[]>([]);
  const [selections, setSelections] = useState<LocalSettlementSelection[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [unavailableCount, setUnavailableCount] = useState(0);
  const [editingRow, setEditingRow] = useState<SummaryRow | null>(null);
  const [feeInput, setFeeInput] = useState('');
  const [feeError, setFeeError] = useState('');
  const [savingFee, setSavingFee] = useState(false);
  const [removingSelection, setRemovingSelection] = useState(false);
  const [clearingSelections, setClearingSelections] = useState(false);
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [settlementDate, setSettlementDate] = useState(() => dateKey(new Date()));
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [finalizing, setFinalizing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [exportModalVisible, setExportModalVisible] = useState(false);
  const [exportSnapshot, setExportSnapshot] = useState<SettlementExportSnapshot | null>(null);
  const exportRef = useRef<any>(null);
  const loadRequestId = useRef(0);

  const totalAgentFee = useMemo(
    () => rows.reduce((total, row) => total + row.agentFee, 0),
    [rows],
  );
  const totalParcelAmount = useMemo(
    () => rows.reduce((total, row) => {
      const amount = Number(row.way.total_amount);
      return total + (Number.isFinite(amount) ? amount : 0);
    }, 0),
    [rows],
  );

  const loadSummary = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    try {
      setError('');
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session) {
        router.replace('/login');
        return;
      }

      setUserId(session.user.id);
      const storedSelections = await getLocalSettlementSelections(session.user.id);
      setSelections(storedSelections);
      if (storedSelections.length === 0) {
        setRows([]);
        setUnavailableCount(0);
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
        setRows([]);
        setUnavailableCount(storedSelections.length);
        setError('Agent account အတွက် city သတ်မှတ်ထားခြင်း မရှိပါ။');
        return;
      }

      const targetCity = city.trim().toUpperCase();
      const loadedWays: SummaryWay[] = [];
      for (let offset = 0; offset < storedSelections.length; offset += ORDER_BATCH_SIZE) {
        const batch = storedSelections.slice(offset, offset + ORDER_BATCH_SIZE);
        const { data, error: queryError } = await supabase
          .from('orders')
          .select(ORDER_COLUMNS)
          .in('id', batch.map((selection) => selection.wayId))
          .eq('status', 'Delivered')
          .eq('is_deleted', false);
        if (queryError) throw queryError;
        loadedWays.push(...((data ?? []) as SummaryWay[]));
      }

      if (requestId !== loadRequestId.current) return;

      const waysById = new Map(loadedWays.map((way) => [String(way.id), way]));
      const summaryRows = storedSelections.flatMap((selection) => {
        const way = waysById.get(selection.wayId);
        if (!way || getLatestTransitDestination(way.transit) !== targetCity) return [];
        return [{ way, agentFee: selection.agentFee }];
      });

      setRows(summaryRows);
      setUnavailableCount(storedSelections.length - summaryRows.length);
    } catch (loadError) {
      console.error('Could not load local settlement summary.', loadError);
      if (requestId === loadRequestId.current) {
        setError('ရွေးထားသော အထုတ်များကို ရယူ၍မရပါ။ အင်တာနက် သို့မဟုတ် local storage ကို စစ်ဆေးပါ။');
      }
    } finally {
      if (requestId === loadRequestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const openFeeEditor = (row: SummaryRow) => {
    setEditingRow(row);
    setFeeInput(String(row.agentFee));
    setFeeError('');
  };

  const saveFee = async () => {
    if (!userId || !editingRow || savingFee) return;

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
      const wayId = String(editingRow.way.id);
      const nextSelections = await saveLocalSettlementFee(userId, wayId, agentFee);
      setSelections(nextSelections);
      setRows((currentRows) =>
        currentRows.map((row) =>
          String(row.way.id) === wayId ? { ...row, agentFee } : row,
        ),
      );
      setEditingRow(null);
    } catch (saveError) {
      console.error('Could not update local settlement agent fee.', saveError);
      setFeeError('Agent fee ကို local မှာ သိမ်း၍မရပါ။ ထပ်ကြိုးစားပါ။');
    } finally {
      setSavingFee(false);
    }
  };

  const removeSelection = async (wayId: string) => {
    if (!userId || removingSelection || clearingSelections) return;

    setRemovingSelection(true);
    try {
      const nextSelections = await removeLocalSettlementSelection(userId, wayId);
      setSelections(nextSelections);
      setRows((currentRows) =>
        currentRows.filter((row) => String(row.way.id) !== wayId),
      );
      setEditingRow(null);
    } catch (removeError) {
      console.error('Could not remove settlement selection.', removeError);
      setFeeError('ရွေးထားမှုကို ဖယ်ရှား၍မရပါ။ ထပ်ကြိုးစားပါ။');
    } finally {
      setRemovingSelection(false);
    }
  };

  const clearAllSelections = async () => {
    if (!userId || clearingSelections || removingSelection) return;

    setClearingSelections(true);
    try {
      await clearLocalSettlementSelections(userId);
      setSelections([]);
      setRows([]);
      setUnavailableCount(0);
      setEditingRow(null);
    } catch (clearError) {
      console.error('Could not clear settlement selections.', clearError);
      setError('ရွေးထားမှုအားလုံးကို ဖယ်ရှား၍မရပါ။ ထပ်ကြိုးစားပါ။');
    } finally {
      setClearingSelections(false);
    }
  };

  const finalizeSettlement = async () => {
    if (!userId || !rows.length || finalizing) return;

    setFinalizing(true);
    setActionError('');
    try {
      for (const row of rows) {
        const wayId = String(row.way.id);
        await updateOrderWithHistory({
          orderId: wayId,
          expectedStatus: 'Delivered',
          changes: {
            status: 'Pay-Checking',
            deliver_date: settlementDate,
            agent_fee: row.agentFee,
          },
          action: 'Order Updated',
          note: `Status: Delivered → Pay-Checking\nAgent Fee: ${row.agentFee.toLocaleString()} Ks\nDeliver Date: ${settlementDate}`,
          status: 'Pay-Checking',
          effective_date: settlementDate,
        });
      }

      setExportSnapshot({
        date: settlementDate,
        rows,
        totalParcelAmount,
        totalAgentFee,
      });
      await clearLocalSettlementSelections(userId);
      setSelections([]);
      setRows([]);
      setUnavailableCount(0);
      setDateModalVisible(false);
      setExportModalVisible(true);
    } catch (finalizeError) {
      console.error('Could not finalize settlement.', finalizeError);
      setActionError(
        finalizeError instanceof Error
          ? finalizeError.message
          : 'Settlement ကို အပြီးသတ်၍မရပါ။',
      );
    } finally {
      setFinalizing(false);
    }
  };

  const buildSettlementHtml = () => {
    const snapshot = exportSnapshot;
    if (!snapshot) return '';
    const tableRows = snapshot.rows
      .map((row) => `
          <tr>
            <td>${escapeHtml(row.way.item_id ?? row.way.id)}</td>
            <td>${escapeHtml(row.way.sender_name)}</td>
            <td>${escapeHtml(row.way.receiver_name)}</td>
            <td style="text-align:right">${row.way.cod_amount == null ? '-' : escapeHtml(row.way.cod_amount)}${row.way.cod_amount == null ? '' : ' ကျပ်'}</td>
            <td style="text-align:right">${row.way.deli_fee == null ? '-' : escapeHtml(row.way.deli_fee)}${row.way.deli_fee == null ? '' : ' ကျပ်'}</td>
            <td style="text-align:right">${row.way.total_amount == null ? '-' : escapeHtml(row.way.total_amount)}${row.way.total_amount == null ? '' : ' ကျပ်'}</td>
            <td style="text-align:right">${row.agentFee.toLocaleString()} ကျပ်</td>
          </tr>
        `).join('');

    return `
      <!doctype html>
      <html>
        <head><meta charset="utf-8"><style>
          @page { size: A4 portrait; margin: 10mm; }
          body { width: 100%; font-family: Arial, sans-serif; color: #0f172a; margin: 0; padding: 0; }
          h1 { font-size: 20px; margin: 0 0 6px; text-align: center; }
          .date { color: #64748b; margin-bottom: 12px; text-align: center; }
          table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 9px; }
          th, td { border: 1px solid #cbd5e1; padding: 5px 3px; overflow-wrap: anywhere; word-break: break-word; }
          th { background: #f1f5f9; }
          th:nth-child(1), td:nth-child(1) { width: 13%; }
          th:nth-child(2), td:nth-child(2),
          th:nth-child(3), td:nth-child(3) { width: 20%; }
          th:nth-child(4), td:nth-child(4),
          th:nth-child(5), td:nth-child(5),
          th:nth-child(6), td:nth-child(6),
          th:nth-child(7), td:nth-child(7) { width: 11.75%; text-align: right; }
          tr { page-break-inside: avoid; }
          .totals { margin-top: 16px; padding: 10px; border: 1px solid #bbf7d0; background: #f0fdf4; }
          .total { margin-top: 6px; text-align: right; font-size: 13px; font-weight: 700; }
        </style></head>
        <body>
          <h1>ငွေရှင်းစာရင်း</h1>
          <div class="date">Transation Date: ${escapeHtml(snapshot.date)}</div>
          <table>
            <thead><tr>
              <th>Item ID</th>
              <th>Sender Name</th>
              <th>Receiver Name</th>
              <th>COD Amount</th>
              <th>Delivery Fee</th>
              <th>Total Amount</th>
              <th>Agent Fee</th>
            </tr></thead>
            <tbody>${tableRows}</tbody>
          </table>
          <div class="totals">
            <div class="total">Total Amount: ${formatAmount(snapshot.totalParcelAmount)}</div>
            <div class="total">Total Agent Fee: ${formatAmount(snapshot.totalAgentFee)}</div>
            <div class="total">Net Total: ${formatAmount(snapshot.totalParcelAmount - snapshot.totalAgentFee)}</div>
          </div>
        </body>
      </html>
    `;
  };

  const exportImage = async () => {
    if (Platform.OS === 'web') {
      setActionError('');
      try {
        const html2canvas = (await import('html2canvas')).default;
        const report = document.createElement('div');
        report.innerHTML = buildSettlementHtml();
        report.style.position = 'fixed';
        report.style.left = '-100000px';
        report.style.top = '0';
        report.style.width = '794px';
        report.style.background = '#ffffff';
        document.body.appendChild(report);
        try {
          const canvas = await html2canvas(report, {
            scale: 2,
            useCORS: true,
            backgroundColor: '#ffffff',
            windowWidth: 794,
          });
          const link = document.createElement('a');
          link.download = `settlement-${settlementDate}.png`;
          link.href = canvas.toDataURL('image/png');
          link.click();
        } finally {
          document.body.removeChild(report);
        }
      } catch (exportError) {
        console.error('Could not export settlement image.', exportError);
        setActionError('Image ထုတ်၍မရပါ။');
      }
      return;
    }

    if (!exportRef.current) return;
    setActionError('');
    try {
      const uri = await captureRef(exportRef, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png' });
      } else {
        setActionError('ဒီ device တွင် image share မရနိုင်ပါ။');
      }
    } catch (exportError) {
      console.error('Could not export settlement image.', exportError);
      setActionError('Image ထုတ်၍မရပါ။');
    }
  };

  useFocusEffect(
    useCallback(() => {
      void loadSummary();
      return () => {
        loadRequestId.current += 1;
      };
    }, [loadSummary]),
  );

  const renderRow = ({ item }: { item: SummaryRow }) => (
    <ParcelCard
      parcel={item.way}
      action={
        <View style={styles.rowActions}>
          <TouchableOpacity
            style={styles.feeBadge}
            onPress={() => openFeeEditor(item)}
            accessibilityRole="button"
            accessibilityLabel={`Agent fee ${formatAmount(item.agentFee)} ကို ပြင်ရန်`}
          >
            <Text style={styles.feeLabel}>Agent fee · ပြင်ရန်</Text>
            <Text style={styles.feeAmount}>{formatAmount(item.agentFee)}</Text>
            <Ionicons name="pencil-outline" size={15} color="#15803d" />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.removeRowButton, removingSelection && styles.buttonDisabled]}
            onPress={() => { void removeSelection(String(item.way.id)); }}
            disabled={removingSelection || clearingSelections}
            accessibilityRole="button"
            accessibilityLabel="ဤအထုတ်ကို ရွေးထားမှုမှ ဖယ်ရှားရန်"
          >
            {removingSelection ? (
              <ActivityIndicator size="small" color="#dc2626" />
            ) : (
              <Ionicons name="close-circle-outline" size={21} color="#dc2626" />
            )}
          </TouchableOpacity>
        </View>
      }
    />
  );

  const selectedSettlementDate = parseDateKey(settlementDate);
  const calendarStart = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const dayCount = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
  const calendarCells: (Date | null)[] = [
    ...Array.from({ length: calendarStart.getDay() }, () => null),
    ...Array.from({ length: dayCount }, (_, index) =>
      new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), index + 1),
    ),
  ];
  while (calendarCells.length % 7 !== 0) calendarCells.push(null);
  const monthLabel = calendarMonth.toLocaleDateString('my-MM', { month: 'long', year: 'numeric' });

  return (
    <SafeAreaView style={[styles.container, isDark && styles.containerDark]}>
      <View style={[styles.header, isDark && styles.headerDark]}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="အထုတ်ရွေးရန် စာမျက်နှာသို့ ပြန်သွားရန်"
        >
          <Ionicons name="arrow-back" size={23} color={isDark ? '#f1f5f9' : '#0f172a'} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, isDark && styles.headerTitleDark]} numberOfLines={1}>
          ငွေရှင်းစာရင်း
        </Text>
        {selections.length > 0 ? (
          <TouchableOpacity
            style={[styles.clearAllButton, (clearingSelections || removingSelection) && styles.buttonDisabled]}
            onPress={() => { void clearAllSelections(); }}
            disabled={clearingSelections || removingSelection}
            accessibilityRole="button"
            accessibilityLabel="ရွေးထားမှုအားလုံးကို ဖယ်ရှားရန်"
          >
            {clearingSelections ? (
              <ActivityIndicator size="small" color="#dc2626" />
            ) : (
              <>
                <Ionicons name="trash-outline" size={16} color="#dc2626" />
                <Text style={styles.clearAllText}>Clear All</Text>
              </>
            )}
          </TouchableOpacity>
        ) : null}
      </View>

      {!loading && !error ? (
        <View style={[styles.summaryCard, isDark && styles.summaryCardDark]}>
          <View style={styles.summaryIcon}>
            <Ionicons name="cash-outline" size={23} color="#15803d" />
          </View>
          <View style={styles.summaryDetails}>
            <Text style={[styles.summaryLabel, isDark && styles.mutedDark]}>
              {rows.length} ခု ရွေးထားသည်
            </Text>
            <View style={styles.formulaRow}>
              <Text style={[styles.formulaLabel, isDark && styles.mutedDark]}>အထုတ်စုစုပေါင်း</Text>
              <Text style={[styles.formulaValue, isDark && styles.formulaValueDark]}>
                {formatAmount(totalParcelAmount)}
              </Text>
            </View>

            <View style={styles.formulaRow}>
              <Text style={[styles.formulaLabel, isDark && styles.mutedDark]}>Agent fee စုစုပေါင်း</Text>
              <Text style={[styles.formulaValue, isDark && styles.formulaValueDark]}>
                {formatAmount(totalAgentFee)}
              </Text>
            </View>
            <View style={styles.settlementRow}>

              <Text style={styles.resultLabel}>ရှင်းရန်ငွေ</Text>
              <Text style={styles.resultAmount}>
                {formatAmount(totalParcelAmount - totalAgentFee)}
              </Text>
            </View>
          </View>
        </View>
      ) : null}

      {unavailableCount > 0 && !error ? (
        <Text style={styles.warning}>
          ရွေးထားသော {unavailableCount} ခုသည် Delivered မဟုတ်တော့ခြင်း သို့မဟုတ် city ပြောင်းလဲခြင်းကြောင့် မပြသနိုင်ပါ။
        </Text>
      ) : null}

      {loading ? (
        <PageLoadingSkeleton isDark={isDark} />
      ) : error ? (
        <View style={styles.stateContainer}>
          <Text style={styles.stateText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={() => { setLoading(true); void loadSummary(); }}
            accessibilityRole="button"
          >
            <Text style={styles.retryButtonText}>ပြန်ကြိုးစားမည်</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          style={styles.list}
          data={rows}
          renderItem={renderRow}
          keyExtractor={(item) => String(item.way.id)}
          initialNumToRender={4}
          maxToRenderPerBatch={6}
          windowSize={7}
          contentContainerStyle={rows.length ? styles.listContent : styles.emptyContent}
          refreshControl={
            <PullToRefreshControl
              refreshing={refreshing}
              onRefresh={() => { setRefreshing(true); void loadSummary(); }}
              tintColor="#f97316"
            />
          }
          ListEmptyComponent={
            <Text style={styles.stateText}>
              {selections.length === 0
                ? 'Agent fee ထည့်ပြီး ရွေးထားသော အထုတ်မရှိသေးပါ။'
                : 'လက်ရှိ Delivered အဖြစ်ရှိပြီး သင့် city နှင့်ကိုက်ညီသော အထုတ်မရှိပါ။'}
            </Text>
          }
        />
      )}

      <View style={[styles.footer, isDark && styles.footerDark]}>
        {rows.length > 0 ? (
          <TouchableOpacity
            style={[styles.finalizeButton, finalizing && styles.buttonDisabled]}
            onPress={() => {
              setActionError('');
              setDateModalVisible(true);
            }}
            disabled={finalizing}
            accessibilityRole="button"
          >
            <Ionicons name="checkmark-done-outline" size={18} color="#ffffff" />
            <Text style={styles.finalizeButtonText}>အတည်ပြုမည်</Text>
          </TouchableOpacity>
        ) : (
          <>
            <Ionicons name="phone-portrait-outline" size={17} color="#64748b" />
            <Text style={[styles.localNote, isDark && styles.mutedDark]}>
              Agent fee နှင့် ရွေးချယ်မှုများကို ဒီ device မှာသာ သိမ်းထားသည်။
            </Text>
          </>
        )}
      </View>

      <Modal
        visible={dateModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!finalizing) setDateModalVisible(false); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.dateModal, isDark && styles.feeModalDark]}>
            <Text style={[styles.modalTitle, isDark && styles.modalTitleDark]}>
              Deliver date ရွေးပါ
            </Text>
            <Text style={styles.selectedDateText}>
              {formatDate(selectedSettlementDate)}
            </Text>
            <View style={styles.calendarHeader}>
              <TouchableOpacity
                style={styles.monthButton}
                onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))}
                accessibilityRole="button"
              >
                <Ionicons name="chevron-back" size={22} color={isDark ? '#cbd5e1' : '#334155'} />
              </TouchableOpacity>
              <Text style={[styles.monthTitle, isDark && styles.modalTitleDark]}>{monthLabel}</Text>
              <TouchableOpacity
                style={styles.monthButton}
                onPress={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))}
                accessibilityRole="button"
              >
                <Ionicons name="chevron-forward" size={22} color={isDark ? '#cbd5e1' : '#334155'} />
              </TouchableOpacity>
            </View>
            <View style={styles.weekRow}>
              {WEEKDAYS.map((weekday) => (
                <Text key={weekday} style={[styles.weekday, isDark && styles.mutedDark]}>
                  {weekday.slice(0, 1)}
                </Text>
              ))}
            </View>
            {Array.from({ length: calendarCells.length / 7 }, (_, row) => (
              <View key={row} style={styles.weekRow}>
                {calendarCells.slice(row * 7, row * 7 + 7).map((date, column) => {
                  const isSelected = date !== null && dateKey(date) === settlementDate;
                  return (
                    <TouchableOpacity
                      key={date ? dateKey(date) : `blank-${row}-${column}`}
                      style={[styles.dayCell, isSelected && styles.selectedDayCell]}
                      disabled={date === null}
                      onPress={() => { if (date) setSettlementDate(dateKey(date)); }}
                      accessibilityRole={date ? 'button' : undefined}
                    >
                      {date && (
                        <Text style={[styles.dayText, isSelected && styles.selectedDayText]}>
                          {date.getDate()}
                        </Text>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
            {!!actionError ? <Text style={styles.feeError}>{actionError}</Text> : null}
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelButton}
                onPress={() => setDateModalVisible(false)}
                disabled={finalizing}
                accessibilityRole="button"
              >
                <Text style={styles.cancelButtonText}>မလုပ်တော့ပါ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveButton, finalizing && styles.buttonDisabled]}
                onPress={() => { void finalizeSettlement(); }}
                disabled={finalizing}
                accessibilityRole="button"
              >
                {finalizing ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={styles.saveButtonText}>အတည်ပြုမည်</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={exportModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setExportModalVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.exportModal, isDark && styles.feeModalDark]}>
            <Text style={[styles.modalTitle, isDark && styles.modalTitleDark]}>
              စာရင်း ထုတ်ယူရန်
            </Text>
            {exportSnapshot ? (
              <View ref={exportRef} collapsable={false} style={styles.reportSheet}>
                <Text style={styles.reportTitle}>ငွေရှင်းရန် စုစည်းစာရင်း</Text>
                <Text style={styles.reportDate}>Deliver date: {exportSnapshot.date}</Text>
                <View style={styles.reportTableHeader}>
                  <Text style={[styles.reportTableCell, styles.reportItemColumn]}>item_id</Text>
                  <Text style={[styles.reportTableCell, styles.reportNameColumn]}>sender_name</Text>
                  <Text style={[styles.reportTableCell, styles.reportNameColumn]}>receiver_name</Text>
                  <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>cod_amount</Text>
                  <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>deli_fee</Text>
                  <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>total_amount</Text>
                  <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>agent_fee</Text>
                </View>
                {exportSnapshot.rows.map((row) => (
                  <View key={String(row.way.id)} style={styles.reportTableRow}>
                    <Text style={[styles.reportTableCell, styles.reportItemColumn]} numberOfLines={2}>
                      {row.way.item_id ?? row.way.id}
                    </Text>
                    <Text style={[styles.reportTableCell, styles.reportNameColumn]} numberOfLines={3}>
                      {row.way.sender_name ?? '-'}
                    </Text>
                    <Text style={[styles.reportTableCell, styles.reportNameColumn]} numberOfLines={3}>
                      {row.way.receiver_name ?? '-'}
                    </Text>
                    <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>{row.way.cod_amount ?? '-'}</Text>
                    <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>{row.way.deli_fee ?? '-'}</Text>
                    <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>{row.way.total_amount ?? '-'}</Text>
                    <Text style={[styles.reportTableCell, styles.reportAmountColumn]}>{row.agentFee}</Text>
                  </View>
                ))}
                <View style={styles.reportTotals}>
                  <Text style={styles.reportTotal}>total_amount: {formatAmount(exportSnapshot.totalParcelAmount)}</Text>
                  <Text style={styles.reportTotal}>total agent fee: {formatAmount(exportSnapshot.totalAgentFee)}</Text>
                  <Text style={styles.reportTotal}>total: {formatAmount(exportSnapshot.totalParcelAmount - exportSnapshot.totalAgentFee)}</Text>
                </View>
              </View>
            ) : null}
            {!!actionError ? <Text style={styles.feeError}>{actionError}</Text> : null}
            <View style={styles.exportActions}>
              <TouchableOpacity
                style={styles.imageExportButton}
                onPress={() => { void exportImage(); }}
                accessibilityRole="button"
              >
                <Ionicons name="image-outline" size={18} color="#ffffff" />
                <Text style={styles.saveButtonText}>ပုံ</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              style={styles.exportCloseButton}
              onPress={() => setExportModalVisible(false)}
              accessibilityRole="button"
            >
              <Text style={styles.cancelButtonText}>ပိတ်မည်</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={editingRow !== null}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!savingFee) setEditingRow(null); }}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : Platform.OS === 'android' ? 'height' : undefined}
        >
          <View style={[styles.feeModal, isDark && styles.feeModalDark]}>
            <Text style={[styles.modalTitle, isDark && styles.modalTitleDark]}>Agent fee ပြင်ရန်</Text>
            {editingRow ? (
              <Text style={[styles.modalWayId, isDark && styles.mutedDark]}>
                Item ID: {editingRow.way.item_id ?? editingRow.way.id}
              </Text>
            ) : null}
            <TextInput
              style={[styles.feeInput, isDark && styles.feeInputDark]}
              value={feeInput}
              onChangeText={setFeeInput}
              placeholder="Agent fee (ကျပ်)"
              placeholderTextColor={isDark ? '#64748b' : '#94a3b8'}
              keyboardType="numeric"
              returnKeyType="done"
              accessibilityLabel="Agent fee ပမာဏ"
            />
            {!!feeError ? <Text style={styles.feeError}>{feeError}</Text> : null}
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelButton}
                onPress={() => setEditingRow(null)}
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
                  <Text style={styles.saveButtonText}>သိမ်းရန်</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const baseStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  containerDark: { backgroundColor: '#0b1220' },
  header: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  headerDark: { borderBottomColor: '#2b3648', backgroundColor: '#151c2a' },
  backButton: { marginRight: 12, padding: 4 },
  headerTitle: { flex: 1, minWidth: 0, color: '#0f172a', fontSize: 18, fontWeight: '700' },
  headerTitleDark: { color: '#f1f5f9' },
  clearAllButton: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginLeft: 8,
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    backgroundColor: '#fff1f2',
  },
  clearAllText: { color: '#dc2626', fontSize: 12, fontWeight: '700' },
  summaryCard: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 12,
    backgroundColor: '#f0fdf4',
  },
  summaryCardDark: { borderColor: '#14532d', backgroundColor: '#10251b' },
  summaryIcon: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 21,
    backgroundColor: '#dcfce7',
  },
  summaryDetails: { flex: 1, minWidth: 0 },
  summaryLabel: { color: '#475569', fontSize: 12 },
  formulaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 5 },
  formulaLabel: { flex: 1, minWidth: 0, color: '#475569', fontSize: 12 },
  formulaValue: { flexShrink: 1, color: '#334155', fontSize: 13, fontWeight: '700', textAlign: 'right' },
  formulaValueDark: { color: '#e2e8f0' },
  formulaOperator: { marginLeft: 2, color: '#64748b', fontSize: 14, fontWeight: '700' },
  settlementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#bbf7d0',
  },
  resultSymbol: { color: '#15803d', fontSize: 17, fontWeight: '800' },
  resultLabel: { flex: 1, minWidth: 0, color: '#166534', fontSize: 13, fontWeight: '700' },
  resultAmount: { flexShrink: 1, color: '#15803d', fontSize: 17, fontWeight: '800', textAlign: 'right' },
  mutedDark: { color: '#94a3b8' },
  warning: {
    width: '92%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    marginTop: 10,
    color: '#b45309',
    fontSize: 12,
    textAlign: 'center',
  },
  list: { flex: 1, minHeight: 0 },
  listContent: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 16,
  },
  emptyContent: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  stateContainer: {
    flex: 1,
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  stateText: { color: '#64748b', fontSize: 14, lineHeight: 21, textAlign: 'center' },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#f97316',
  },
  retryButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  feeBadge: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#dcfce7',
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  removeRowButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    backgroundColor: '#fff1f2',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: '#0f172a99',
  },
  feeModal: {
    width: '100%',
    maxWidth: 420,
    padding: 20,
    borderRadius: 16,
    backgroundColor: '#ffffff',
  },
  feeModalDark: { backgroundColor: '#151c2a' },
  modalTitle: { color: '#0f172a', fontSize: 18, fontWeight: '700' },
  modalTitleDark: { color: '#f1f5f9' },
  modalWayId: { marginTop: 6, color: '#64748b', fontSize: 13 },
  feeInput: {
    marginTop: 16,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    color: '#0f172a',
    fontSize: 16,
  },
  feeInputDark: { borderColor: '#475569', color: '#f1f5f9', backgroundColor: '#0b1220' },
  feeError: { marginTop: 8, color: '#dc2626', fontSize: 12 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 18 },
  cancelButton: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#e2e8f0',
  },
  cancelButtonText: { color: '#334155', fontSize: 14, fontWeight: '600' },
  saveButton: {
    minWidth: 88,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#f97316',
  },
  saveButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  buttonDisabled: { opacity: 0.6 },
  feeLabel: { color: '#166534', fontSize: 12, fontWeight: '600' },
  feeAmount: { color: '#15803d', fontSize: 13, fontWeight: '800' },
  finalizeButton: {
    width: '100%',
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 8,
    backgroundColor: '#15803d',
  },
  finalizeButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  dateModal: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '90%',
    padding: 18,
    borderRadius: 16,
    backgroundColor: '#ffffff',
  },
  selectedDateText: {
    marginTop: 8,
    color: '#15803d',
    fontSize: 14,
    fontWeight: '700',
  },
  calendarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  monthButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
  },
  monthTitle: { color: '#334155', fontSize: 14, fontWeight: '700' },
  weekRow: { flexDirection: 'row', marginTop: 4 },
  weekday: {
    flex: 1,
    color: '#64748b',
    fontSize: 11,
    textAlign: 'center',
  },
  dayCell: {
    flex: 1,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 2,
    borderRadius: 8,
  },
  selectedDayCell: { backgroundColor: '#f97316' },
  dayText: { color: '#334155', fontSize: 13, fontWeight: '600' },
  selectedDayText: { color: '#ffffff', fontWeight: '800' },
  exportModal: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    maxHeight: '88%',
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#ffffff',
  },
  reportSheet: {
    position: 'absolute',
    left: 10000,
    top: 10000,
    width: '100%',
    maxWidth: 794,
    padding: 16,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: '#ffffff',
  },
  reportTitle: { color: '#0f172a', fontSize: 20, fontWeight: '800', textAlign: 'center' },
  reportDate: { marginTop: 6, marginBottom: 12, color: '#64748b', fontSize: 12, textAlign: 'center' },
  reportTableHeader: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f1f5f9',
  },
  reportTableRow: {
    flexDirection: 'row',
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#cbd5e1',
  },
  reportTableCell: {
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderRightWidth: 1,
    borderRightColor: '#cbd5e1',
    color: '#334155',
    fontSize: 10,
  },
  reportItemColumn: { width: '13%' },
  reportNameColumn: { width: '20%' },
  reportAmountColumn: { width: '11.75%', textAlign: 'right' },
  reportTotals: {
    marginTop: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 6,
    backgroundColor: '#f0fdf4',
  },
  reportTotal: {
    marginTop: 3,
    color: '#15803d',
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'right',
  },
  exportRowOld: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  exportActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  imageExportButton: {
    flex: 1,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 8,
    backgroundColor: '#3b82f6',
  },
  exportCloseButton: {
    alignSelf: 'center',
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  footer: {
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    backgroundColor: '#ffffff',
  },
  footerDark: { borderTopColor: '#2b3648', backgroundColor: '#151c2a' },
  localNote: { flexShrink: 1, color: '#64748b', fontSize: 11, textAlign: 'center' },
});
