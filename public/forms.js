// Edit dialogs for clients, contacts, deals and activities.
import { api, byId, clientOptions, currencyOptions, stateOptions, formDialog, state } from './ui.js';
import { todayISO } from './shared/calc.js';

function editor(table, title, fields, record, defaults = {}, after) {
  formDialog({
    title: `${record ? 'Edit' : 'New'} ${title}`,
    fields,
    values: record || defaults,
    onSubmit: async (values) => {
      const body = { ...defaults, ...values };
      const out = record ? await api('PUT', `${table}/${record.id}`, body) : await api('POST', table, body);
      after?.(out.id || record.id);
    },
    onDelete: record && (async () => {
      await api('DELETE', `${table}/${record.id}`);
      if (table === 'clients') location.hash = '#/clients';
    }),
  });
}

export const clientForm = (record) => editor('clients', 'client', [
  { name: 'name', label: 'Company / client name', required: true, wide: true },
  { name: 'contact_person', label: 'Contact person' },
  { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'website', label: 'Website' },
  { name: 'address', label: 'Billing address', type: 'textarea', wide: true },
  { name: 'city', label: 'City' },
  { name: 'pincode', label: 'PIN / ZIP' },
  { name: 'country', label: 'Country', default: 'India' },
  { name: 'state_code', label: 'State (India)', type: 'select', options: stateOptions },
  { name: 'gstin', label: 'GSTIN (if registered)' },
  { name: 'currency', label: 'Billing currency', type: 'select', options: currencyOptions },
  { name: 'source', label: 'Lead source (referral, website, LinkedIn…)' },
  { name: 'tags', label: 'Tags' },
  { name: 'notes', label: 'Notes', type: 'textarea', wide: true },
], record, {}, (id) => { if (!record) location.hash = `#/clients/${id}`; });

export const contactForm = (record, clientId) => editor('contacts', 'contact', [
  { name: 'name', label: 'Name', required: true },
  { name: 'role', label: 'Role' },
  { name: 'phone', label: 'Phone', type: 'tel' },
  { name: 'email', label: 'Email', type: 'email' },
], record, { client_id: record?.client_id ?? clientId });

export const dealForm = (record, clientId) => {
  const stages = state.data.settings.stages;
  editor('deals', 'deal', [
    { name: 'title', label: 'Project / deal title', required: true, wide: true },
    { name: 'client_id', label: 'Client', type: 'select', options: clientOptions(), required: true },
    { name: 'stage', label: 'Stage', type: 'select', options: stages.map((s) => [s.name, s.name]) },
    { name: 'value', label: 'Expected value', type: 'number' },
    { name: 'currency', label: 'Currency', type: 'select', options: currencyOptions },
    { name: 'fx_rate', label: 'Rate to INR (foreign currency only)', type: 'number' },
    { name: 'expected_close', label: 'Expected close date', type: 'date' },
    ...(record ? [
      { name: 'probability', label: 'Win probability %', type: 'number' },
      { name: 'lost_reason', label: 'Lost reason' },
    ] : []),
    { name: 'notes', label: 'Notes', type: 'textarea', wide: true },
  ], record, { client_id: clientId || '', stage: stages[0].name, currency: byId(state.data.clients, clientId)?.currency || 'INR' });
};

export const ACTIVITY_TYPES = ['task', 'call', 'email', 'meeting', 'note'];

export const activityForm = (record, clientId) => {
  const deals = state.data.deals.filter((d) => !clientId || d.client_id === Number(clientId));
  editor('activities', 'activity', [
    { name: 'type', label: 'Type', type: 'select', options: ACTIVITY_TYPES.map((t) => [t, t]) },
    { name: 'due_date', label: 'Follow-up / due date', type: 'date' },
    { name: 'client_id', label: 'Client', type: 'select', options: clientOptions(), required: true },
    { name: 'deal_id', label: 'Deal (optional)', type: 'select', options: [['', 'None'], ...deals.map((d) => [d.id, d.title])] },
    { name: 'subject', label: 'Summary', required: true, wide: true },
    { name: 'details', label: 'Details', type: 'textarea', wide: true },
    { name: 'done', label: 'Done', type: 'checkbox' },
  ], record, { client_id: clientId || '', type: 'task', due_date: todayISO() });
};
