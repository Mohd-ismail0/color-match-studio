import { useState, useEffect, useMemo, useCallback } from 'react';
import { useLocation, Link } from 'react-router-dom';
import { Header } from '@/components/colorCorrector/Header';
import { CalibrationCodePanel } from '@/components/colorCorrector/CalibrationCodePanel';
import { BatchProcessor } from '@/components/colorCorrector/BatchProcessor';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  CalibrationPreset,
  CalibrationRevision,
  CalibrationSelection,
} from '@/types/colorCorrector';
import { getAllPresets, isPresetPersisted } from '@/lib/presetStorage';
import { Settings2, Check, AlertCircle, Fingerprint } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

function revisionLabel(revision: CalibrationRevision): string {
  return `rev ${revision.revision} • ${revision.mode === 'advanced' ? 'multi-point' : '3-point'} • ${formatDistanceToNow(
    revision.createdAt,
    { addSuffix: true }
  )} • ${revision.fingerprint.slice(0, 8)}`;
}

export default function BatchProcess() {
  const location = useLocation();
  const [presets, setPresets] = useState<CalibrationPreset[]>([]);
  const [transientPresets, setTransientPresets] = useState<CalibrationPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [selectedRevisionNumber, setSelectedRevisionNumber] = useState<number | null>(null);

  useEffect(() => {
    const stored = getAllPresets();
    setPresets(stored);

    const incoming = location.state?.preset as CalibrationPreset | undefined;
    const incomingRevision = location.state?.revision as number | undefined;
    const incomingPresetId = location.state?.presetId as string | undefined;
    if (incoming) {
      // Only an explicit revision supplied by the calibrate page is selected.
      // No component here ever falls back to "latest".
      setSelectedPresetId(incoming.id);
      setSelectedRevisionNumber(
        Number.isInteger(incomingRevision) ? (incomingRevision as number) : null
      );
      if (!isPresetPersisted(incoming.id)) {
        setTransientPresets([incoming]);
      } else {
        setTransientPresets([]);
      }
      return;
    }

    if (incomingPresetId && stored.some((p) => p.id === incomingPresetId)) {
      // Coming from the preset library: pick the profile, but require the user
      // to choose an explicit revision unless one was supplied deliberately.
      setSelectedPresetId(incomingPresetId);
      setSelectedRevisionNumber(
        Number.isInteger(incomingRevision) ? (incomingRevision as number) : null
      );
      setTransientPresets([]);
      return;
    }

    setTransientPresets([]);
  }, [location.state]);

  const selectablePresets = useMemo(() => {
    if (transientPresets.length === 0) return presets;
    const ids = new Set(presets.map((p) => p.id));
    return [...transientPresets.filter((p) => !ids.has(p.id)), ...presets];
  }, [presets, transientPresets]);

  const selectedPreset = selectablePresets.find((p) => p.id === selectedPresetId) ?? null;

  const selectedRevision =
    selectedPreset?.revisions?.find((r) => r.revision === selectedRevisionNumber) ?? null;

  const selection: CalibrationSelection | null = useMemo(() => {
    if (!selectedPreset || !selectedRevision) return null;
    return {
      presetId: selectedPreset.id,
      presetName: selectedPreset.name,
      revision: selectedRevision,
    };
  }, [selectedPreset, selectedRevision]);

  const handlePresetChange = (presetId: string) => {
    setSelectedPresetId(presetId);
    setSelectedRevisionNumber(null);
  };

  const hasAnyPreset = selectablePresets.length > 0;

  return (
    <div className="min-h-screen bg-background">
      <Header />

      <main id="main-content" className="container py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold">Batch Processor</h1>
            <p className="text-muted-foreground mt-1 text-sm sm:text-base">
              Select a saved calibration profile and an explicit revision, then correct locally in
              your browser.
            </p>
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            {hasAnyPreset ? (
              <Select value={selectedPresetId || undefined} onValueChange={handlePresetChange}>
                <SelectTrigger className="w-full sm:w-[260px] min-h-10">
                  <SelectValue placeholder="Select a calibration preset" />
                </SelectTrigger>
                <SelectContent>
                  {selectablePresets.map((preset) => {
                    const unsaved =
                      transientPresets.some((p) => p.id === preset.id) &&
                      !isPresetPersisted(preset.id);
                    return (
                      <SelectItem key={preset.id} value={preset.id}>
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="truncate">{preset.name}</span>
                          {unsaved && (
                            <span className="text-xs text-muted-foreground shrink-0">(unsaved)</span>
                          )}
                        </div>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            ) : (
              <Button className="w-full sm:w-auto min-h-10" asChild>
                <Link to="/calibrate">
                  <Settings2 className="w-4 h-4 mr-2" />
                  Create Preset
                </Link>
              </Button>
            )}
          </div>
        </div>

        {selectedPreset && (
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="revision-select" className="text-xs text-muted-foreground">
                Revision (required — never implicit)
              </Label>
              <Select
                value={selectedRevisionNumber === null ? undefined : String(selectedRevisionNumber)}
                onValueChange={(v) => setSelectedRevisionNumber(Number(v))}
              >
                <SelectTrigger id="revision-select" className="w-full min-h-10">
                  <SelectValue placeholder="Select a revision" />
                </SelectTrigger>
                <SelectContent>
                  {(selectedPreset.revisions ?? [])
                    .slice()
                    .sort((a, b) => b.revision - a.revision)
                    .map((revision) => (
                      <SelectItem key={revision.revision} value={String(revision.revision)}>
                        {revisionLabel(revision)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              {(selectedPreset.revisions?.length ?? 0) === 0 && (
                <p className="text-xs text-destructive">
                  This preset has no saved revisions. Reopen it in Calibrate and save once.
                </p>
              )}
            </div>
          </div>
        )}

        {selection && (
          <Card className="bg-success/5 border-success/20">
            <CardContent className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 py-4">
              <div className="p-2 rounded-full bg-success/10 w-fit shrink-0">
                <Check className="w-5 h-5 text-success" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">
                  Using: {selection.presetName} — revision {selection.revision.revision}
                </p>
                <p className="text-sm text-muted-foreground">
                  {selection.revision.mode === 'advanced' ? 'Multi-point' : '3-point'} •{' '}
                  {selection.revision.points.length} points •{' '}
                  {selection.revision.provenance.warnings.length} warning
                  {selection.revision.provenance.warnings.length === 1 ? '' : 's'} • algorithm{' '}
                  {selection.revision.algorithmVersion}
                </p>
                <p className="text-xs text-muted-foreground font-mono truncate flex items-center gap-1 mt-1">
                  <Fingerprint className="w-3 h-3 shrink-0" aria-hidden="true" />
                  {selection.revision.fingerprint}
                </p>
              </div>
              <Button variant="outline" size="sm" className="w-full sm:w-auto min-h-9" asChild>
                <Link to="/calibrate" state={{ preset: selectedPreset }}>
                  Edit
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {hasAnyPreset && !selection && (
          <Card className="bg-warning/10 border-warning/30">
            <CardContent className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 py-4">
              <div className="p-2 rounded-full bg-warning/15 w-fit shrink-0">
                <AlertCircle className="w-5 h-5 text-warning" />
              </div>
              <div className="min-w-0">
                <p className="font-medium">No revision selected</p>
                <p className="text-sm text-muted-foreground">
                  Choose a preset and then a specific revision. Batch results are always tied to that
                  revision's fingerprint.
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        <CalibrationCodePanel allowImageTest />

        {!hasAnyPreset && (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <Settings2 className="w-12 h-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-medium mb-2">No presets available</h3>
              <p className="text-muted-foreground mb-4">
                Create a calibration preset first, or check a colour code against the API.
              </p>
              <Button asChild>
                <Link to="/calibrate">
                  <Settings2 className="w-4 h-4 mr-2" />
                  Create Your First Preset
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

        {hasAnyPreset && <BatchProcessor selection={selection} />}
      </main>
    </div>
  );
}
