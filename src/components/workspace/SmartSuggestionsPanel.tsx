import { useState } from 'react';
import { Check, Lightbulb, Pencil, Plus, X } from 'lucide-react';
import type { ProjectSuggestion } from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';

interface SmartSuggestionsPanelProps {
  suggestions: ProjectSuggestion[];
  onUpdateSuggestion: (id: string, patch: Partial<ProjectSuggestion>) => void;
  onAddSuggestion: (suggestion: ProjectSuggestion) => void;
}

export function SmartSuggestionsPanel({
  suggestions,
  onUpdateSuggestion,
  onAddSuggestion,
}: SmartSuggestionsPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftRationale, setDraftRationale] = useState('');

  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newRationale, setNewRationale] = useState('');
  const [newCategory, setNewCategory] =
    useState<ProjectSuggestion['category']>('clarification');

  const visible = suggestions.filter((s) => s.status !== 'dismissed');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    onAddSuggestion({
      id: `sug-${Date.now()}`,
      title: newTitle.trim(),
      rationale:
        newRationale.trim() || 'Added during brief discovery review.',
      category: newCategory,
      priority: 'Medium',
      status: 'open',
    });
    setNewTitle('');
    setNewRationale('');
    setShowAdd(false);
  };

  return (
    <SpatialCard tiltIntensity="none" className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3.5">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-[#FF7135]" />
          <h3 className="font-display text-base font-semibold text-[#F7F5EE]">
            Recommended Next Actions
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#11130F] px-2.5 py-1 text-xs font-medium text-[#F7F5EE] hover:border-[#FF7135]/50 hover:text-[#FF7135]"
        >
          <Plus className="h-3 w-3" />
          Add Action
        </button>
      </div>

      {showAdd && (
        <form
          onSubmit={handleAdd}
          className="mt-4 grid grid-cols-1 gap-2.5 rounded-xl border border-white/[0.08] bg-[#050605] p-3.5 sm:grid-cols-12"
        >
          <input
            type="text"
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Next action title..."
            className="surface-well rounded-lg px-3 py-1.5 text-xs text-[#F7F5EE] sm:col-span-5"
          />
          <input
            type="text"
            value={newRationale}
            onChange={(e) => setNewRationale(e.target.value)}
            placeholder="Rationale..."
            className="surface-well rounded-lg px-3 py-1.5 text-xs text-[#F7F5EE] sm:col-span-4"
          />
          <select
            value={newCategory}
            onChange={(e) =>
              setNewCategory(e.target.value as ProjectSuggestion['category'])
            }
            className="surface-well rounded-lg px-2.5 py-1.5 text-xs text-[#F7F5EE] sm:col-span-2"
          >
            <option value="clarification">Clarification</option>
            <option value="architecture">Architecture</option>
            <option value="risk">Risk</option>
            <option value="qa">QA</option>
          </select>
          <button
            type="submit"
            className="rounded-lg bg-[#FF7135] px-3 py-1.5 text-xs font-semibold text-[#080908] sm:col-span-1"
          >
            Add
          </button>
        </form>
      )}

      {visible.length === 0 ? (
        <p className="py-5 text-xs text-[#9A9E96]">
          All recommended discovery actions have been completed or dismissed.
        </p>
      ) : (
        <div className="mt-3 divide-y divide-white/[0.06]">
          {visible.map((sug) => {
            const isEditing = editingId === sug.id;
            return (
              <div key={sug.id} className="py-3 text-xs">
                {isEditing ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      className="surface-well w-full rounded-lg px-3 py-1.5 text-xs text-[#F7F5EE]"
                    />
                    <input
                      type="text"
                      value={draftRationale}
                      onChange={(e) => setDraftRationale(e.target.value)}
                      className="surface-well w-full rounded-lg px-3 py-1.5 text-xs text-[#C9C5BC]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-2 py-1 text-[#9A9E96]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSuggestion(sug.id, {
                            title: draftTitle.trim() || sug.title,
                            rationale: draftRationale.trim() || sug.rationale,
                          });
                          setEditingId(null);
                        }}
                        className="rounded bg-[#FF7135] px-2.5 py-1 font-semibold text-[#080908]"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className={sug.status === 'done' ? 'opacity-50' : ''}>
                      <div className="flex items-center gap-2 text-[10px]">
                        <span className="font-mono uppercase text-[#FF7135]">
                          {sug.category}
                        </span>
                        <span className="text-[#9A9E96]">· {sug.priority}</span>
                        {sug.status === 'done' && (
                          <span className="text-emerald-400">· Completed</span>
                        )}
                      </div>
                      <p
                        className={`mt-1 text-xs font-medium ${
                          sug.status === 'done'
                            ? 'line-through text-[#9A9E96]'
                            : 'text-[#F7F5EE]'
                        }`}
                      >
                        {sug.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#9A9E96]">
                        {sug.rationale}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSuggestion(sug.id, {
                            status: sug.status === 'done' ? 'open' : 'done',
                          })
                        }
                        title={sug.status === 'done' ? 'Reopen action' : 'Mark done'}
                        className={`rounded p-1.5 ${
                          sug.status === 'done'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(sug.id);
                          setDraftTitle(sug.title);
                          setDraftRationale(sug.rationale);
                        }}
                        title="Edit action"
                        className="rounded p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateSuggestion(sug.id, { status: 'dismissed' })
                        }
                        title="Dismiss suggestion"
                        className="rounded p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-red-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SpatialCard>
  );
}
