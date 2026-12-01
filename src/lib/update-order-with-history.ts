import { supabase } from './supabase';

type OrderHistoryChangeOptions = {
  orderId: string | number;
  expectedStatus: string;
  changes: Record<string, string | number | null>;
  action: string;
  note: string;
  status?: string;
  effective_date?: string;
  transitSnapshot?: string;
};

async function getAgentCityForCurrentUser() {
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session) throw new Error('Login session မရှိပါ။ ပြန်လည်ဝင်ရောက်ပါ။');

  const { data: agent, error: agentError } = await supabase
    .from('agents')
    .select('city')
    .eq('user_id', session.user.id)
    .maybeSingle();
  if (agentError) throw agentError;

  const city = typeof agent?.city === 'string' ? agent.city.trim() : '';
  if (!city) throw new Error('Agent account အတွက် city သတ်မှတ်ထားခြင်း မရှိပါ။');
  return city;
}

export async function updateOrderWithHistory({
  orderId,
  expectedStatus,
  changes,
  action,
  note,
  status,
  effective_date,
  transitSnapshot,
}: OrderHistoryChangeOptions) {
  const [operator, { data: order, error: orderError }] = await Promise.all([
    getAgentCityForCurrentUser(),
    supabase
      .from('orders')
      .select('status, history')
      .eq('id', orderId)
      .eq('is_deleted', false)
      .maybeSingle(),
  ]);

  if (orderError) throw orderError;
  if (!order || order.status !== expectedStatus) {
    throw new Error('Order status ပြောင်းလဲသွားပါသည်။ စာရင်းကို ပြန်စစ်ပါ။');
  }
  if (order.history != null && !Array.isArray(order.history)) {
    throw new Error('Order history သည် JSON array မဟုတ်ပါ။');
  }

  const history = order.history ?? [];
  const historyEntry = {
    timestamp: new Date().toISOString(),
    action,
    operator,
    note,
    ...(status ? { status } : {}),
    ...(effective_date ? { effective_date } : {}),
  };
  let updateQuery = supabase
    .from('orders')
    .update({
      ...changes,
      history: [...history, historyEntry],
    })
    .eq('id', orderId)
    .eq('status', expectedStatus)
    .eq('is_deleted', false);

  updateQuery = order.history == null
    ? updateQuery.is('history', null)
    : updateQuery.eq('history', JSON.stringify(history));
  if (transitSnapshot !== undefined) {
    updateQuery = updateQuery.eq('transit', transitSnapshot);
  }

  const { data, error: updateError } = await updateQuery.select('id').maybeSingle();
  if (updateError) throw updateError;
  if (!data) {
    throw new Error('Order သို့မဟုတ် history ပြောင်းလဲသွားပါသည်။ ထပ်မံကြိုးစားပါ။');
  }

  return data;
}
