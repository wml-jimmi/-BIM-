import { ref, watch } from 'vue';
import { read } from './api';
import { account } from './session';
import type { InboxApproval } from './approval';

export const actionable = ref<InboxApproval[]>([]);
let request: AbortController | undefined;
export async function refreshActionable() {
  request?.abort();
  if (!account.value) { actionable.value = []; return; }
  const controller = new AbortController();
  request = controller;
  try {
    const rows = await read<InboxApproval[]>('approvals', controller.signal);
    if (!controller.signal.aborted) actionable.value = rows.filter(row => row.canDecide);
  } catch {
    if (!controller.signal.aborted) actionable.value = [];
  }
}
watch(() => account.value?.id, () => { actionable.value = []; void refreshActionable(); });
