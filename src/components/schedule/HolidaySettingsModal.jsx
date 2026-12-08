import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useToast } from '../Toast';
import Spinner from '../Spinner';
import { showAlert } from '../../utils/dialog';
import { useCurrentUser } from '../../lib/currentUser';

export default function HolidaySettingsModal({ onClose, onSaved }) {
  const { isManager } = useCurrentUser();
  const showToast = useToast();
  const [settings, setSettings] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newDate, setNewDate] = useState('');
  const [newLabel, setNewLabel] = useState('');

  const load = useCallback(async () => {
    const [settingsRes, holidaysRes] = await Promise.all([
      supabase.from('schedule_settings').select('*').eq('id', 1).single(),
      supabase.from('holidays').select('*').order('date', { ascending: true }),
    ]);
    if (settingsRes.error) { showAlert('Erro ao carregar configurações: ' + settingsRes.error.message); setLoading(false); return; }
    setSettings(settingsRes.data);
    setHolidays(holidaysRes.data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  // O calendário mudou: o banco reencaixa as tarefas abertas de todos os
  // projetos (dias úteis, feriados e dependências). Concluídas não mudam.
  async function recalculateAndReport() {
    const { data: projects } = await supabase.from('projects').select('id');
    let changed = 0;
    for (const p of projects || []) {
      const { data, error } = await supabase.rpc('reschedule_project', { p_project: p.id });
      if (error) { console.error(error); continue; }
      changed += Number(data) || 0;
    }
    if (changed) showAlert(`Cronogramas ajustados ao calendário: ${changed} tarefa(s) aberta(s) mudaram de data para respeitar dias úteis, feriados e dependências. Tarefas concluídas não mudam.`);
  }

  async function saveSettings() {
    const { error } = await supabase.from('schedule_settings').update({
      daily_working_hours: settings.daily_working_hours,
      saturday_is_business_day: settings.saturday_is_business_day,
      sunday_is_business_day: settings.sunday_is_business_day,
      use_national_holidays: settings.use_national_holidays,
      updated_at: new Date().toISOString(),
    }).eq('id', 1);
    if (error) { showAlert('Erro ao salvar: ' + error.message); return; }
    showToast('Configurações salvas');
    onSaved();
    await recalculateAndReport();
  }

  async function addHoliday() {
    if (!newDate || !newLabel.trim()) { showAlert('Preencha data e nome do feriado.'); return; }
    const { error } = await supabase.from('holidays').insert({ date: newDate, label: newLabel.trim() });
    if (error) { showAlert('Erro ao adicionar feriado: ' + error.message); return; }
    setNewDate(''); setNewLabel('');
    load();
    onSaved();
    await recalculateAndReport();
  }

  async function removeHoliday(holiday) {
    const { error } = await supabase.from('holidays').delete().eq('id', holiday.id);
    if (error) { showAlert('Erro ao remover feriado: ' + error.message); return; }
    load();
    onSaved();
    await recalculateAndReport();
  }

  if (loading || !settings) {
    return <div className="overlay"><div className="modal"><Spinner /></div></div>;
  }

  return (
    <div className="overlay">
      <div className="modal wide">
        <h3>Calendário e dias úteis</h3>
        <p className="version-column-hint">
          As regras abaixo valem para <strong>todas</strong> as tarefas de <strong>todos os projetos</strong>, incluindo tarefas com duração em Horas, Dias ou Semanas.
          {!isManager && <> <strong>Só admin ou coordenador pode alterar.</strong></>}
        </p>

        <fieldset className="plain-fieldset" disabled={!isManager}>

        <label className="checkbox-row">
          <input type="checkbox" checked={settings.saturday_is_business_day} onChange={e => setSettings(s => ({ ...s, saturday_is_business_day: e.target.checked }))} />
          Sábado conta como dia útil
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={settings.sunday_is_business_day} onChange={e => setSettings(s => ({ ...s, sunday_is_business_day: e.target.checked }))} />
          Domingo conta como dia útil
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={settings.use_national_holidays} onChange={e => setSettings(s => ({ ...s, use_national_holidays: e.target.checked }))} />
          Considerar feriados nacionais automaticamente (inclui Carnaval e Corpus Christi)
        </label>

        <label>Horas de trabalho por dia</label>
        <input
          type="number" min="1" step="0.5"
          value={settings.daily_working_hours}
          onChange={e => setSettings(s => ({ ...s, daily_working_hours: Number(e.target.value) || 8 }))}
        />
        <p className="version-column-hint">
          Usado para converter tarefas com duração em <strong>Horas</strong> para dias úteis (ex: com 8h/dia, uma tarefa de 16h dura 2 dias úteis), e como sugestão inicial ao cadastrar um recurso novo.
        </p>

        <button className="secondary small" onClick={saveSettings}>Salvar configurações</button>

        <h4 className="version-history-title">Feriados personalizados</h4>
        <div className="row">
          <div>
            <label>Data</label>
            <input type="date" value={newDate} onChange={e => setNewDate(e.target.value)} />
          </div>
          <div>
            <label>Nome</label>
            <input value={newLabel} onChange={e => setNewLabel(e.target.value)} placeholder="Ex: Aniversário da cidade" />
          </div>
        </div>
        <button className="secondary small" onClick={addHoliday}>+ Adicionar feriado</button>
        </fieldset>

        {holidays.length === 0 ? (
          <p className="empty-state">Nenhum feriado personalizado cadastrado.</p>
        ) : (
          <div className="version-history-list">
            {holidays.map(h => (
              <div key={h.id} className="trash-row">
                <div className="trash-row-info"><strong>{h.label}</strong><small>{h.date.split('-').reverse().join('/')}</small></div>
                {isManager && <button className="icon-btn delete-col" onClick={() => removeHoliday(h)}>✕</button>}
              </div>
            ))}
          </div>
        )}

        <div className="actions">
          <button className="secondary" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>
  );
}