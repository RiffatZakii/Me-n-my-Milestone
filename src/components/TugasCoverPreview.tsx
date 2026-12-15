import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type TouchEvent,
} from 'react';
import { ChevronLeft, ChevronRight, Download, FileText, Loader2 } from 'lucide-react';
import type { getDocument } from 'pdfjs-dist';
import type { StoredTugas } from '../utils/tugasStorage';

type PdfDocumentProxy = Awaited<ReturnType<typeof getDocument>['promise']>;

interface PdfJsModule {
  getDocument: typeof getDocument;
  GlobalWorkerOptions: { workerSrc: string };
}

let pdfjsModulePromise: Promise<PdfJsModule> | null = null;

function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs as unknown as PdfJsModule;
    });
  }
  return pdfjsModulePromise;
}

const PAGE_CACHE_LIMIT = 6;
const RENDER_TARGET_WIDTH = 1400;

interface TugasCoverPreviewProps {
  file: StoredTugas;
  src?: string;
  /** When true the card stretches to fill the available fullscreen panel. */
  fullscreen?: boolean;
}

/**
 * Cover-style preview for an uploaded tugas.
 *
 * Renders PDF pages (first page by default) into a 16:9 card with a blurred
 * backdrop, arrow controls, and carousel dots - one dot per page. Images are
 * shown as a single slide. The document is decoded lazily with pdf.js so the
 * main bundle stays untouched until a PDF preview is actually needed.
 */
export function TugasCoverPreview({ file, src, fullscreen = false }: TugasCoverPreviewProps) {
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(1);
  const [page, setPage] = useState(1);
  const [pageImage, setPageImage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const pageCacheRef = useRef<Map<number, string>>(new Map());
  const touchStartXRef = useRef<number | null>(null);

  const canPaginate = numPages > 1;

  const goToPage = useCallback(
    (next: number) => {
      setPage((current) => {
        if (numPages <= 1) return 1;
        const wrapped = ((next - 1 + numPages) % numPages) + 1;
        return wrapped === current ? current : wrapped;
      });
    },
    [numPages],
  );

  const goPrev = useCallback(() => goToPage(page - 1), [goToPage, page]);
  const goNext = useCallback(() => goToPage(page + 1), [goToPage, page]);

  // Load the document (or image) whenever the selected tugas changes.
  useEffect(() => {
    let cancelled = false;
    let openedTask: ReturnType<typeof getDocument> | null = null;

    pageCacheRef.current.clear();
    setPdfDoc(null);
    setPage(1);
    setNumPages(1);
    setPageImage(null);
    setHasError(false);
    setIsLoading(file.kind === 'pdf');

    if (file.kind === 'image') {
      setPageImage(src ?? null);
      setIsLoading(!src);
      return () => {
        cancelled = true;
      };
    }

    if (file.kind !== 'pdf' || (!file.fileBlob && !src)) {
      setIsLoading(false);
      setHasError(true);
      return () => {
        cancelled = true;
      };
    }

    (async () => {
      try {
        const buffer = file.fileBlob
          ? await file.fileBlob.arrayBuffer()
          : await (await fetch(src as string)).arrayBuffer();

        const pdfjs = await loadPdfJs();
        const loadingTask = pdfjs.getDocument({ data: buffer });
        openedTask = loadingTask;
        const doc = await loadingTask.promise;

        if (cancelled) {
          void loadingTask.destroy();
          return;
        }

        setPdfDoc(doc);
        setNumPages(Math.max(1, doc.numPages));
      } catch {
        if (!cancelled) {
          setHasError(true);
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (openedTask) {
        void openedTask.destroy();
      }
    };
  }, [file.id, file.kind, file.fileBlob, src]);

  // Render the current page to an offscreen canvas and cache it as a data URL.
  useEffect(() => {
    if (!pdfDoc || file.kind !== 'pdf') return;

    const cached = pageCacheRef.current.get(page);
    if (cached) {
      setPageImage(cached);
      setHasError(false);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    let renderTask: { cancel: () => void } | null = null;

    setIsLoading(true);

    (async () => {
      const pdfPage = await pdfDoc.getPage(page);
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const scale = Math.min(3, Math.max(1, RENDER_TARGET_WIDTH / baseViewport.width));
      const viewport = pdfPage.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));

      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas 2D context unavailable');

      // PDF pages can be transparent; a white sheet keeps the preview readable.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);

      const task = pdfPage.render({ canvas, viewport });
      renderTask = task;
      await task.promise;

      if (cancelled) return;

      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      pageCacheRef.current.set(page, dataUrl);
      if (pageCacheRef.current.size > PAGE_CACHE_LIMIT) {
        const oldestKey = pageCacheRef.current.keys().next().value;
        if (typeof oldestKey === 'number') {
          pageCacheRef.current.delete(oldestKey);
        }
      }

      setPageImage(dataUrl);
      setHasError(false);
    })()
      .catch((error: unknown) => {
        if (cancelled) return;
        if ((error as { name?: string })?.name === 'RenderingCancelledException') return;
        setHasError(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, page, file.kind]);

  // In fullscreen, the arrow keys should page the document even while focus
  // sits on the fullscreen toggle or a dot. When focus is already inside the
  // card, the card's own key handler below takes care of it instead.
  useEffect(() => {
    if (!fullscreen || !canPaginate) return;

    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (rootRef.current?.contains(event.target as Node)) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      }
    };

    window.addEventListener('keydown', handleWindowKeyDown);
    return () => window.removeEventListener('keydown', handleWindowKeyDown);
  }, [canPaginate, fullscreen, goNext, goPrev]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!canPaginate) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goPrev();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      goNext();
    }
  };

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    touchStartXRef.current = event.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    if (startX === null || !canPaginate) return;

    const endX = event.changedTouches[0]?.clientX;
    if (typeof endX !== 'number') return;

    const delta = endX - startX;
    if (Math.abs(delta) < 48) return;
    if (delta < 0) goNext();
    else goPrev();
  };

  return (
    <div
      ref={rootRef}
      className={`group relative w-full overflow-hidden rounded-xl border border-white/10 bg-[#060b16] focus-visible:outline-2 focus-visible:outline-emerald-400 ${
        fullscreen ? 'min-h-0 flex-1' : 'aspect-[16/9] min-h-[300px]'
      }`}
      tabIndex={canPaginate ? 0 : -1}
      role="region"
      aria-label={`Pratinjau ${file.title}`}
      aria-roledescription="carousel"
      onKeyDown={handleKeyDown}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {pageImage && (
        <>
          <img
            src={pageImage}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-30 blur-2xl"
          />
          <img
            src={pageImage}
            alt={
              file.kind === 'pdf'
                ? `Halaman ${page} dari ${numPages} - ${file.title}`
                : file.title
            }
            className={`relative z-10 h-full w-full object-contain ${
              fullscreen ? 'p-3 sm:p-6 md:p-8' : 'p-2 sm:p-3'
            }`}
            draggable={false}
            onError={() => setHasError(true)}
            onLoad={() => setHasError(false)}
          />
        </>
      )}

      {!pageImage && !hasError && (
        <div className="absolute inset-0 z-10 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3 text-slate-200/70">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-300" />
            <span className="type-meta font-medium text-white/70">
              {file.kind === 'pdf' ? 'Membuka pratinjau PDF...' : 'Memuat pratinjau...'}
            </span>
          </div>
        </div>
      )}

      {hasError && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/12 border border-emerald-400/25 flex items-center justify-center text-emerald-300">
            <FileText className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">Pratinjau tidak tersedia</p>
            <p className="text-xs text-slate-100/60 mt-1">
              File tetap tersimpan. Kamu masih bisa mengunduhnya.
            </p>
          </div>
          {src && (
            <a
              href={src}
              download={file.fileName || file.title}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-emerald-400 text-emerald-950 font-bold text-xs hover:bg-emerald-300 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh File</span>
            </a>
          )}
        </div>
      )}

      {isLoading && pageImage && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/25">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-300" />
        </div>
      )}

      {canPaginate && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Halaman sebelumnya"
            className={`absolute left-3 top-1/2 z-30 -translate-y-1/2 grid place-items-center w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-black/45 border border-white/15 text-white backdrop-blur-sm transition-all cursor-pointer hover:bg-emerald-400 hover:text-emerald-950 hover:border-emerald-300 ${
              fullscreen
                ? 'opacity-100'
                : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100'
            }`}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={goNext}
            aria-label="Halaman berikutnya"
            className={`absolute right-3 top-1/2 z-30 -translate-y-1/2 grid place-items-center w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-black/45 border border-white/15 text-white backdrop-blur-sm transition-all cursor-pointer hover:bg-emerald-400 hover:text-emerald-950 hover:border-emerald-300 ${
              fullscreen
                ? 'opacity-100'
                : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100'
            }`}
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <div
            className={`absolute inset-x-0 bottom-0 z-30 flex items-end gap-3 px-4 pb-3 pt-10 bg-gradient-to-t from-black/65 via-black/20 to-transparent ${
              numPages <= 12 ? 'justify-center' : 'justify-end'
            }`}
          >
            {numPages <= 12 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {Array.from({ length: numPages }, (_, index) => {
                  const pageNumber = index + 1;
                  const isActive = pageNumber === page;
                  return (
                    <button
                      key={pageNumber}
                      type="button"
                      onClick={() => goToPage(pageNumber)}
                      aria-label={`Halaman ${pageNumber}`}
                      aria-current={isActive ? 'true' : undefined}
                      className={`h-1.5 rounded-full transition-all cursor-pointer ${
                        isActive
                          ? 'w-5 bg-emerald-400'
                          : 'w-1.5 bg-white/45 hover:bg-white/80'
                      }`}
                    />
                  );
                })}
              </div>
            )}

            <span className="type-meta text-xs font-semibold tracking-[0.04em] text-white/85 shrink-0">
              {page} / {numPages}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
