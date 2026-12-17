import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  GitBranch,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { resolveRequirementInfo } from '../../lib/evidence.ts';
import { getFirebaseAuthHeaders } from '../../lib/firebase.ts';
import type {
  AnalysisBrief,
  DependencyRelationType,
  RequirementDependency,
} from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';

interface DependenciesPanelProps {
  brief: AnalysisBrief;
  onAddDependency: (dep: RequirementDependency) => void;
  onRemoveDependency: (depId: string) => void;
  onReplaceDependencies: (deps: RequirementDependency[]) => void;
}

export function DependenciesPanel({
  brief,
  onAddDependency,
  onRemoveDependency,
  onReplaceDependencies,
}: DependenciesPanelProps) {
  const deps = brief.dependencies || [];
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState(brief.confirmedRequirements[0]?.id || '');
  const [targetId, setTargetId] = useState(
    brief.confirmedRequirements[1]?.id || 'comp-custom'
  );
  const [customTargetLabel, setCustomTargetLabel] = useState('');
  const [relationType, setRelationType] = useState<DependencyRelationType>('requires');
  const [reason, setReason] = useState('');
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reqCatalog = useMemo(() => {
    const map = new Map<
      string,
      { id: string; code: string; label: string; status: string; kind: 'req' | 'comp' }
    >();
    brief.confirmedRequirements.forEach((r, idx) =>
      map.set(r.id, {
        id: r.id,
        code: r.reqCode || `REQ-${String(idx + 1).padStart(3, '0')}`,
        label: r.title,
        status: r.status,
        kind: 'req',
      })
    );
    brief.ambiguousRequirements.forEach((a, idx) =>
      map.set(a.id, {
        id: a.id,
        code:
          a.reqCode ||
          `REQ-${String(brief.confirmedRequirements.length + idx + 1).padStart(3, '0')}`,
        label: a.title,
        status: a.status,
        kind: 'req',
      })
    );
    brief.missingRequirements.forEach((m, idx) =>
      map.set(m.id, {
        id: m.id,
        code:
          m.reqCode ||
          `REQ-${String(
            brief.confirmedRequirements.length +
              brief.ambiguousRequirements.length +
              idx +
              1
          ).padStart(3, '0')}`,
        label: m.title,
        status: m.status,
        kind: 'req',
      })
    );
    deps.forEach((d) => {
      if (!map.has(d.sourceId)) {
        const resolved = resolveRequirementInfo(brief, d.sourceId);
        map.set(d.sourceId, resolved
          ? {
              id: d.sourceId,
              code: resolved.reqCode,
              label: resolved.title,
              status: 'pending',
              kind: 'req',
            }
          : {
              id: d.sourceId,
              code: d.sourceId.toUpperCase().slice(0, 10),
              label: d.sourceId,
              status: 'pending',
              kind: 'comp',
            });
      }
      if (!map.has(d.targetId)) {
        const resolved = resolveRequirementInfo(brief, d.targetId);
        map.set(d.targetId, resolved
          ? {
              id: d.targetId,
              code: resolved.reqCode,
              label: resolved.title,
              status: 'pending',
              kind: 'req',
            }
          : {
              id: d.targetId,
              code: 'COMP',
              label: d.targetLabel || d.targetId.replace(/^comp-/, '').replace(/-/g, ' '),
              status: 'approved',
              kind: 'comp',
            });
      }
    });
    return map;
  }, [brief, deps]);

  const nodesInGraph = useMemo(() => {
    const ids = new Set<string>();
    deps.forEach((d) => {
      ids.add(d.sourceId);
      ids.add(d.targetId);
    });
    const list = Array.from(ids)
      .map((id) => reqCatalog.get(id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n));
    return list;
  }, [deps, reqCatalog]);

  // Compute clean two-column SVG layout (source nodes left, target/component nodes right)
  const graphLayout = useMemo(() => {
    const sources = nodesInGraph.filter((n) => n.kind === 'req');
    const comps = nodesInGraph.filter((n) => n.kind === 'comp');
    const leftNodes = sources.slice(0, Math.ceil(nodesInGraph.length / 2));
    const rightNodes =
      comps.length > 0
        ? [
            ...sources.slice(Math.ceil(nodesInGraph.length / 2)),
            ...comps,
          ]
        : sources.slice(Math.ceil(nodesInGraph.length / 2));

    const positions = new Map<string, { x: number; y: number }>();
    const rowHeight = 70;

    leftNodes.forEach((n, idx) => {
      positions.set(n.id, { x: 18, y: 24 + idx * rowHeight });
    });
    rightNodes.forEach((n, idx) => {
      if (!positions.has(n.id)) {
        positions.set(n.id, { x: 430, y: 24 + idx * rowHeight });
      }
    });

    const maxRows = Math.max(leftNodes.length, rightNodes.length, 2);
    const height = Math.max(240, maxRows * rowHeight + 40);
    return { positions, height };
  }, [nodesInGraph]);

  const dependencyWarnings = useMemo(() => {
    const warnings: string[] = [];
    deps.forEach((d) => {
      const src = reqCatalog.get(d.sourceId);
      const tgt = reqCatalog.get(d.targetId);
      if (d.relationType === 'conflicts_with') {
        warnings.push(
          `Conflict edge: ${src?.label || d.sourceId} ↔ ${tgt?.label || d.targetLabel || d.targetId}`
        );
      } else if (tgt?.status === 'rejected' && src?.status === 'approved') {
        warnings.push(
          `Broken dependency: Approved "${src.label}" ${d.relationType} rejected "${tgt.label}"`
        );
      }
    });
    return warnings;
  }, [deps, reqCatalog]);

  const handleSuggestWithAI = async () => {
    setIsSuggesting(true);
    setError(null);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const response = await fetch('/api/dependencies/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ brief }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error || `Dependency scan failed (${response.status}).`);
        return;
      }
      if (Array.isArray(body?.dependencies)) {
        onReplaceDependencies(body.dependencies);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach dependency mapper.'
      );
    } finally {
      setIsSuggesting(false);
    }
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceId || !reason.trim()) return;
    const isCustomComp = targetId === 'comp-custom';
    const finalTargetId = isCustomComp
      ? `comp-${customTargetLabel
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || Date.now()}`
      : targetId;

    if (sourceId === finalTargetId) return;

    onAddDependency({
      id: `dep-${Date.now()}`,
      sourceId,
      targetId: finalTargetId,
      targetLabel: isCustomComp ? customTargetLabel.trim() || 'Technical Component' : undefined,
      relationType,
      reason: reason.trim(),
    });
    setReason('');
    setCustomTargetLabel('');
  };

  const reqOptions = [
    ...brief.confirmedRequirements,
    ...brief.ambiguousRequirements,
    ...brief.missingRequirements,
  ];

  return (
    <section aria-label="Requirement dependency mapping" className="space-y-6">
      <SpatialCard tiltIntensity="none" className="p-6">
        <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
              Requirement Dependency Graph
            </h2>
            <p className="mt-0.5 text-xs text-[#9A9E96]">
              Visualize prerequisite links, technical component dependencies, and
              dependency conflicts across the project scope.
            </p>
          </div>

          <button
            type="button"
            disabled={isSuggesting}
            onClick={handleSuggestWithAI}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12141A] px-3.5 py-2 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135]/60 hover:text-[#FF7135] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isSuggesting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF7135]" />
                Mapping Dependencies...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5 text-[#FF7135]" />
                Auto-Map with AI
              </>
            )}
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        {dependencyWarnings.length > 0 && (
          <div className="mt-4 space-y-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            {dependencyWarnings.map((w, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Interactive SVG Graph (desktop / tablet) */}
        {deps.length > 0 && (
          <div className="mt-5 hidden overflow-x-auto rounded-xl border border-white/[0.07] bg-[#090B10] p-4 md:block">
            <svg
              viewBox={`0 0 680 ${graphLayout.height}`}
              className="w-full min-w-[600px]"
              role="img"
              aria-label="Interactive requirement dependency graph"
            >
              {/* Edges */}
              {deps.map((d) => {
                const p1 = graphLayout.positions.get(d.sourceId);
                const p2 = graphLayout.positions.get(d.targetId);
                if (!p1 || !p2) return null;
                const x1 = p1.x + 210;
                const y1 = p1.y + 24;
                const x2 = p2.x;
                const y2 = p2.y + 24;
                const highlighted =
                  !selectedNodeId ||
                  selectedNodeId === d.sourceId ||
                  selectedNodeId === d.targetId;
                const strokeColor =
                  d.relationType === 'conflicts_with'
                    ? '#E07A5F'
                    : d.relationType === 'blocks'
                      ? '#FF963D'
                      : '#FF7135';

                const midX = (x1 + x2) / 2;
                return (
                  <g key={d.id} opacity={highlighted ? 1 : 0.2}>
                    <path
                      d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={selectedNodeId ? 2 : 1.5}
                      strokeDasharray={
                        d.relationType === 'conflicts_with' ? '4 4' : undefined
                      }
                    />
                    <circle cx={x2} cy={y2} r={3.5} fill={strokeColor} />
                  </g>
                );
              })}

              {/* Nodes */}
              {nodesInGraph.map((node) => {
                const pos = graphLayout.positions.get(node.id);
                if (!pos) return null;
                const isSelected = selectedNodeId === node.id;
                const isConnected =
                  selectedNodeId &&
                  deps.some(
                    (d) =>
                      (d.sourceId === selectedNodeId && d.targetId === node.id) ||
                      (d.targetId === selectedNodeId && d.sourceId === node.id)
                  );

                return (
                  <g
                    key={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    onClick={() =>
                      setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                    }
                    className="cursor-pointer"
                  >
                    <rect
                      width={210}
                      height={48}
                      rx={8}
                      fill={isSelected ? '#192236' : '#10141D'}
                      stroke={
                        isSelected
                          ? '#FF7135'
                          : isConnected
                            ? '#6E91B8'
                            : 'rgba(255,255,255,0.12)'
                      }
                      strokeWidth={isSelected ? 1.5 : 1}
                    />
                    <text
                      x={10}
                      y={17}
                      fill="#FF7135"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      {node.code}
                    </text>
                    <text
                      x={10}
                      y={34}
                      fill="#F1EEE7"
                      fontSize="11"
                      fontWeight="500"
                    >
                      {node.label.length > 26
                        ? `${node.label.slice(0, 25)}…`
                        : node.label}
                    </text>
                  </g>
                );
              })}
            </svg>
            <p className="mt-2 text-[11px] text-[#7B8290]">
              Click any node to isolate its upstream and downstream dependency edges.
            </p>
          </div>
        )}

        {/* Add Dependency Relationship Form */}
        <form
          onSubmit={handleAdd}
          className="mt-5 grid grid-cols-1 gap-3 rounded-xl border border-white/[0.07] bg-[#050605] p-4 lg:grid-cols-12"
        >
          <select
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
            aria-label="Source requirement"
            className="surface-well rounded-lg px-3 py-2 text-xs text-[#F7F5EE] lg:col-span-3"
          >
            {reqOptions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.reqCode || r.id} · {r.title}
              </option>
            ))}
          </select>

          <select
            value={relationType}
            onChange={(e) =>
              setRelationType(e.target.value as DependencyRelationType)
            }
            aria-label="Dependency type"
            className="surface-well rounded-lg px-3 py-2 text-xs text-[#FF7135] lg:col-span-2"
          >
            <option value="requires">requires</option>
            <option value="blocks">blocks</option>
            <option value="conflicts_with">conflicts with</option>
            <option value="relates_to">relates to</option>
          </select>

          <select
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            aria-label="Target requirement or component"
            className="surface-well rounded-lg px-3 py-2 text-xs text-[#F7F5EE] lg:col-span-3"
          >
            <option value="comp-custom">+ Technical Component...</option>
            {reqOptions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.reqCode || r.id} · {r.title}
              </option>
            ))}
          </select>

          {targetId === 'comp-custom' && (
            <input
              type="text"
              value={customTargetLabel}
              onChange={(e) => setCustomTargetLabel(e.target.value)}
              placeholder="Component (e.g. Payment Gateway)"
              className="surface-well rounded-lg px-3 py-2 text-xs text-[#F7F5EE] lg:col-span-2"
              required
            />
          )}

          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why this dependency exists..."
            className={`surface-well rounded-lg px-3 py-2 text-xs text-[#F7F5EE] ${
              targetId === 'comp-custom' ? 'lg:col-span-2' : 'lg:col-span-3'
            }`}
            required
          />

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#FF7135] px-3 py-2 text-xs font-semibold text-[#080908] hover:brightness-105 lg:col-span-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Link
          </button>
        </form>

        {/* Accessible / Mobile List View */}
        <div className="mt-5 divide-y divide-white/[0.06]">
          {deps.length === 0 ? (
            <div className="py-10 text-center">
              <GitBranch className="mx-auto h-6 w-6 text-[#6E91B8]" />
              <p className="mt-2 text-xs text-[#9A9E96]">
                No dependency relationships mapped yet. Click Auto-Map with AI or link two
                items above.
              </p>
            </div>
          ) : (
            deps.map((dep) => {
              const src = reqCatalog.get(dep.sourceId);
              const tgt = reqCatalog.get(dep.targetId);
              return (
                <div
                  key={dep.id}
                  className="flex items-start justify-between gap-3 py-3 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-[#F1EEE7]">
                        {src?.code ? `${src.code}: ` : ''}
                        {src?.label || dep.sourceId}
                      </span>
                      <span className="rounded border border-white/10 bg-[#11130F] px-1.5 py-0.5 font-mono text-[10px] text-[#FF7135]">
                        {dep.relationType}
                      </span>
                      <span className="font-medium text-[#9EC1E6]">
                        {tgt?.code && tgt.kind === 'req' ? `${tgt.code}: ` : ''}
                        {tgt?.label || dep.targetLabel || dep.targetId}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#9A9E96]">{dep.reason}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRemoveDependency(dep.id)}
                    title="Remove dependency"
                    className="rounded p-1.5 text-[#7B8290] hover:bg-[#191B16] hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </SpatialCard>
    </section>
  );
}
