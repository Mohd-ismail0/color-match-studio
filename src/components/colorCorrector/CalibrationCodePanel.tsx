import { useCallback, useState } from 'react';
import { Check, Fingerprint, KeyRound, Loader2, ShieldAlert, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import {
  correctImageViaCode,
  describePublicApiError,
  fileToBase64,
  verifyCalibrationCode,
  type PublicCorrectionResult,
  type PublicPresetResult,
} from '@/lib/publicApi';

const BASE_KEY = 'colorPublicApiBase';
const WORD_KEY = 'colorCalibrationWord';

function readSession(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function rememberSession(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode: the field simply is not remembered */
  }
}

/**
 * The colour code is the whole calibration, so this panel needs no token: it
 * asks the public API to re-derive the code and report what it got.
 * `allowImageTest` additionally sends ONE image so the result can be compared
 * against the local engine — uploads are opt-in and never batched here.
 */
export function CalibrationCodePanel({
  allowImageTest = false,
  title = 'Check a colour code against the API',
}: {
  allowImageTest?: boolean;
  title?: string;
}) {
  const [baseUrl, setBaseUrl] = useState(() => readSession(BASE_KEY));
  const [word, setWord] = useState(() => readSession(WORD_KEY));
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PublicPresetResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [corrected, setCorrected] = useState<PublicCorrectionResult & { url: string } | null>(null);

  const handleVerify = useCallback(async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    setCorrected(null);
    rememberSession(BASE_KEY, baseUrl);
    rememberSession(WORD_KEY, word);
    try {
      setResult(await verifyCalibrationCode(code, baseUrl));
    } catch (caught) {
      setError(describePublicApiError(caught));
    } finally {
      setBusy(false);
    }
  }, [baseUrl, code, word]);

  const handleCorrect = useCallback(async () => {
    if (!file) return;
    setUploadBusy(true);
    setError(null);
    try {
      const imageBase64 = await fileToBase64(file);
      const outcome = await correctImageViaCode({ code, imageBase64, word, baseUrl });
      setCorrected({ ...outcome, url: URL.createObjectURL(outcome.blob) });
    } catch (caught) {
      setError(describePublicApiError(caught));
    } finally {
      setUploadBusy(false);
    }
  }, [baseUrl, code, file, word]);

  return (
    <Card>
      <CardContent className="space-y-3 py-4">
        <div className="flex items-center gap-2">
          <Fingerprint className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-medium">{title}</p>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="code-input" className="text-xs text-muted-foreground">
              Colour code
            </Label>
            <Input
              id="code-input"
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                setResult(null);
                setCorrected(null);
              }}
              placeholder="LC2-…"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="code-base" className="text-xs text-muted-foreground">
              API origin (blank = this site)
            </Label>
            <Input
              id="code-base"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              placeholder="https://colour.xsama.org"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
            />
          </div>
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="code-word" className="text-xs text-muted-foreground flex items-center gap-1">
              <KeyRound className="w-3 h-3" aria-hidden="true" />
              Access word (optional)
            </Label>
            <Input
              id="code-word"
              value={word}
              onChange={(event) => setWord(event.target.value)}
              placeholder="published in the API docs"
              autoComplete="off"
              spellCheck={false}
              className="text-xs"
            />
          </div>
          <div className="flex items-end">
            <Button onClick={handleVerify} disabled={busy || !code.trim()} className="w-full min-h-10">
              {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Verify code
            </Button>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <ShieldAlert className="w-4 h-4 shrink-0 text-destructive" aria-hidden="true" />
              {error}
            </p>
          </div>
        )}

        {result && (
          <div className="rounded-lg border border-success/30 bg-success/5 p-3 text-sm space-y-2">
            <p className="flex items-center gap-2 font-medium">
              <Check className="w-4 h-4 text-success" aria-hidden="true" />
              The server reads this code as tier “{result.tier}” · {result.points} points · ΔE{' '}
              {Number.isFinite(result.residual) ? result.residual.toFixed(2) : 'n/a'}
            </p>
            <p className="text-xs text-muted-foreground font-mono break-all">{result.code}</p>
            <p className="text-xs text-muted-foreground">
              Clipping {(result.diagnostics.clippingFraction * 100).toFixed(0)}% · saturation retained{' '}
              {(result.diagnostics.saturationRetention * 100).toFixed(0)}% ·{' '}
              {result.diagnostics.rank1 ? 'single-axis shift' : 'full colour transform'}
            </p>
            {result.warnings.length > 0 && (
              <ul className="text-xs text-warning space-y-1 list-disc pl-4">
                {result.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {allowImageTest && (
          <div className="space-y-2 pt-1 border-t">
            <p className="text-xs text-muted-foreground">
              One image at a time, for comparing the server against this browser. The public endpoint
              allows about 20 corrections per minute per client, so keep running batches on the local
              engine. Nothing is uploaded unless you press the button.
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5 flex-1 min-w-[220px]">
                <Label htmlFor="code-image" className="text-xs text-muted-foreground">
                  Test image
                </Label>
                <Input
                  id="code-image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="text-xs"
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setCorrected(null);
                  }}
                />
              </div>
              <Button
                variant="outline"
                onClick={handleCorrect}
                disabled={uploadBusy || !file || !result}
                className="min-h-10"
                title={result ? undefined : 'Verify the code first'}
              >
                {uploadBusy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Wand2 className="w-4 h-4 mr-2" />}
                Correct on server
              </Button>
              {corrected && (
                <a
                  href={corrected.url}
                  download="server-corrected.png"
                  className="text-xs underline text-muted-foreground"
                >
                  download ({corrected.blob.size} bytes)
                </a>
              )}
            </div>
            {corrected && (
              <img
                src={corrected.url}
                alt="Server-corrected preview"
                className="max-h-48 rounded-md border object-contain bg-muted"
              />
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
