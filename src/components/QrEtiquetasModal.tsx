import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import { CatalogoOp } from '../types';
import { hoy } from '../utils/helpers';
import {
  buildQrString,
  buildZplLabel,
  LABEL_SIZES,
  LabelSizeId,
  QrOpPayload,
} from '../utils/qr';

interface QrEtiquetasModalProps {
  catalogo: CatalogoOp[];
  onClose: () => void;
  onToast: (t: 'ok' | 'error', m: string) => void;
}

interface CatalogFlatRow {
  key: string;
  op: string;
  sap: string;
  modelo: string;
  desc: string;
  cliente: string;
  ped: number;
}

type PrintMode = 'a4-esquina' | 'rollo' | 'a4-grilla';
type LabelFormatMode = 'oficina-qr' | 'solo-qr' | 'estandar';

const QR_PRINT_CFG_KEY = 'ctrl_qr_print_cfg';

interface StoredPrintCfg {
  sizeId?: LabelSizeId;
  customW?: string;
  customH?: string;
  printMode?: PrintMode;
  formatMode?: LabelFormatMode;
  scalePct?: string;
  offsetX?: string;
  offsetY?: string;
  loteTexto?: string;
}

function loadPrintCfg(): StoredPrintCfg {
  try {
    const raw = localStorage.getItem(QR_PRINT_CFG_KEY);
    return raw ? (JSON.parse(raw) as StoredPrintCfg) : {};
  } catch {
    return {};
  }
}

function fmtFechaDmy(iso: string): string {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export const QrEtiquetasModal: React.FC<QrEtiquetasModalProps> = ({
  catalogo,
  onClose,
  onToast,
}) => {
  const initCfg = useMemo(() => loadPrintCfg(), []);
  const [busqueda, setBusqueda] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [activeKey, setActiveKey] = useState<string>('');
  const [formatMode, setFormatMode] = useState<LabelFormatMode>(initCfg.formatMode || 'oficina-qr');
  const [sizeId, setSizeId] = useState<LabelSizeId>(initCfg.sizeId || '100x50');
  const [customW, setCustomW] = useState(initCfg.customW || '100');
  const [customH, setCustomH] = useState(initCfg.customH || '50');
  const [printMode, setPrintMode] = useState<PrintMode>(initCfg.printMode || 'a4-esquina');
  const [scalePct, setScalePct] = useState(initCfg.scalePct || '35');
  const [offsetX, setOffsetX] = useState(initCfg.offsetX || '0');
  const [offsetY, setOffsetY] = useState(initCfg.offsetY || '0');
  const [copies, setCopies] = useState('1');
  const [usarRango, setUsarRango] = useState(true);
  const [rangoDesde, setRangoDesde] = useState('1');
  const [rangoHasta, setRangoHasta] = useState('1');
  const [fechaEtiq, setFechaEtiq] = useState(() => hoy());
  const [loteTexto, setLoteTexto] = useState(initCfg.loteTexto || '');
  const [unidEmp, setUnidEmp] = useState('');
  const [empaque, setEmpaque] = useState<'caja' | 'paquete'>('caja');
  const [incluirPed, setIncluirPed] = useState(true);
  const [previewUrl, setPreviewUrl] = useState('');
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(
        QR_PRINT_CFG_KEY,
        JSON.stringify({
          sizeId,
          customW,
          customH,
          printMode,
          formatMode,
          scalePct,
          offsetX,
          offsetY,
          loteTexto,
        })
      );
    } catch {}
  }, [sizeId, customW, customH, printMode, formatMode, scalePct, offsetX, offsetY, loteTexto]);

  const rangeNumbers: (number | null)[] = useMemo(() => {
    if (!usarRango) return [null];
    const a = Math.max(0, parseInt(rangoDesde, 10) || 1);
    const b = Math.max(0, parseInt(rangoHasta, 10) || a);
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    const list: number[] = [];
    for (let n = start; n <= end && list.length < 300; n++) {
      list.push(n);
    }
    return list.length ? list : [1];
  }, [usarRango, rangoDesde, rangoHasta]);

  const resolvedDims = useMemo(() => {
    if (sizeId === 'custom') {
      const w = Math.min(200, Math.max(25, Number(customW) || 100));
      const h = Math.min(200, Math.max(20, Number(customH) || 50));
      return { widthMm: w, heightMm: h };
    }
    const sz = LABEL_SIZES[sizeId] || LABEL_SIZES['100x50'];
    return { widthMm: sz.widthMm, heightMm: sz.heightMm };
  }, [sizeId, customW, customH]);

  const flatRows: CatalogFlatRow[] = useMemo(() => {
    const out: CatalogFlatRow[] = [];
    catalogo.forEach((c) => {
      const ms = c.modelos && c.modelos.length ? c.modelos : [];
      if (ms.length > 1) {
        ms.forEach((m, idx) => {
          const p = parseInt(String(m.cantidadTotal || ''), 10);
          out.push({
            key: `${c.op}__${idx}`,
            op: c.op,
            sap: m.sap || c.sap || '',
            modelo: m.modelo || '',
            desc: m.descripcion || c.descripcionBase || c.descripcion || '',
            cliente: c.cliente || '',
            ped: !isNaN(p) && p > 0 ? p : c.cantidadTotal || 0,
          });
        });
      } else {
        const m0 = ms[0];
        out.push({
          key: `${c.op}__0`,
          op: c.op,
          sap: (m0?.sap || c.sap || '').trim(),
          modelo: m0?.modelo || '',
          desc: (m0?.descripcion || c.descripcion || '').trim(),
          cliente: c.cliente || '',
          ped: c.cantidadTotal || 0,
        });
      }
    });
    return out;
  }, [catalogo]);

  const filtradas = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q) return flatRows.slice(0, 120);
    return flatRows
      .filter((r) =>
        `${r.op} ${r.sap} ${r.modelo} ${r.desc} ${r.cliente}`.toLowerCase().includes(q)
      )
      .slice(0, 120);
  }, [flatRows, busqueda]);

  useEffect(() => {
    if (!activeKey && flatRows.length > 0) {
      setActiveKey(flatRows[0].key);
      setSelectedKeys([flatRows[0].key]);
    }
  }, [flatRows, activeKey]);

  const activeRow =
    flatRows.find((r) => r.key === activeKey) ||
    filtradas[0] ||
    flatRows[0] ||
    null;

  const buildPayloadForRow = (r: CatalogFlatRow): QrOpPayload => ({
    op: r.op,
    sap: r.sap || undefined,
    desc: r.desc || undefined,
    cli: r.cliente || undefined,
    ped: incluirPed && r.ped > 0 ? r.ped : undefined,
    u: parseInt(unidEmp, 10) > 0 ? parseInt(unidEmp, 10) : undefined,
    emp: parseInt(unidEmp, 10) > 0 ? empaque : undefined,
  });

  const activeQrData = activeRow ? buildQrString(buildPayloadForRow(activeRow)) : '';

  useEffect(() => {
    let cancelled = false;
    if (!activeQrData) {
      setPreviewUrl('');
      return;
    }
    QRCode.toDataURL(activeQrData, {
      width: 240,
      margin: 1,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) setPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPreviewUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeQrData]);

  const toggleSelect = (k: string) => {
    setActiveKey(k);
    setSelectedKeys((prev) =>
      prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
    );
  };

  const rowsToOutput = useMemo(() => {
    if (selectedKeys.length > 0) {
      const set = new Set(selectedKeys);
      const list = flatRows.filter((r) => set.has(r.key));
      if (list.length > 0) return list;
    }
    return activeRow ? [activeRow] : [];
  }, [selectedKeys, flatRows, activeRow]);

  const handlePrintLabels = async () => {
    if (!rowsToOutput.length) {
      onToast('error', 'Selecciona al menos una OP del catálogo');
      return;
    }

    const { widthMm, heightMm } = resolvedDims;
    const numCopies = Math.min(50, Math.max(1, parseInt(copies, 10) || 1));
    const totalToPrint = rowsToOutput.length * rangeNumbers.length * numCopies;
    if (totalToPrint > 300) {
      onToast('error', `Máximo 300 etiquetas por impresión (actual: ${totalToPrint}). Reduce el rango o las copias.`);
      return;
    }

    const scaleNum = Math.min(200, Math.max(10, Number(scalePct) || 35));
    const scaleFactor = scaleNum / 100;
    const offX = Math.min(80, Math.max(-20, Number(offsetX) || 0));
    const offY = Math.min(80, Math.max(-20, Number(offsetY) || 0));
    const fechaTxt = fmtFechaDmy(fechaEtiq || hoy());
    const loteTrim = loteTexto.trim();

    const escapeHtml = (s: string) =>
      String(s || '').replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c)
      );

    const rendered = await Promise.all(
      rowsToOutput.map(async (row) => {
        const payload = buildPayloadForRow(row);
        const qrText = buildQrString(payload);
        const dataUrl = await QRCode.toDataURL(qrText, {
          width: 480,
          margin: 1,
          errorCorrectionLevel: 'M',
        });
        return { row, payload, dataUrl };
      })
    );

    const isSmall = widthMm <= 55 || heightMm <= 34;
    const isMedium = !isSmall && (widthMm <= 75 || heightMm <= 44);
    const isSquareLarge = widthMm >= 80 && heightMm >= 80;
    const qrMm = isSmall
      ? Math.max(16, Math.min(24, heightMm - 7))
      : isMedium
      ? Math.max(22, Math.min(30, heightMm - 10))
      : isSquareLarge
      ? Math.min(48, Math.round(heightMm * 0.46))
      : Math.max(26, Math.min(40, heightMm - 11));
    const qrOfMm = isSmall
      ? Math.max(16, Math.min(24, heightMm - 4))
      : isMedium
      ? Math.max(24, Math.min(34, heightMm - 6))
      : Math.max(28, Math.min(42, heightMm - 8, Math.round(widthMm * 0.39)));
    const qrSoloMm = Math.max(16, Math.min(widthMm - 2, heightMm - 2));

    const labelsHtml: string[] = [];
    rendered.forEach(({ row, payload, dataUrl }) => {
      rangeNumbers.forEach((lblNum) => {
        for (let cp = 0; cp < numCopies; cp++) {
          let card = '';
          if (formatMode === 'solo-qr') {
            card = `<div class="lbl-solo"><img src="${dataUrl}" alt="QR" /></div>`;
          } else if (formatMode === 'oficina-qr') {
            card = `
              <div class="lbl-of">
                <div class="off-left">
                  <div class="off-emp">EXITUNO S.A.C.</div>
                  ${row.cliente ? `<div class="off-cli">${escapeHtml(row.cliente)}</div>` : ''}
                  <div class="off-cod">COD EXITUNO: <span>${escapeHtml(row.sap || '—')}</span></div>
                  ${row.desc ? `<div class="off-desc">${escapeHtml(row.desc)}</div>` : ''}
                  <div class="off-meta">
                    <span class="off-k">OP:</span><span>${escapeHtml(row.op)}</span>
                    <span class="off-k">FECHA:</span><span>${escapeHtml(fechaTxt)}</span>
                    <span class="off-k">CANT:</span><span>${payload.u ? `${payload.u} &nbsp; UND` : '— &nbsp; UND'}</span>
                    ${loteTrim ? `<span class="off-lote">${escapeHtml(loteTrim)}</span>` : ''}
                  </div>
                  ${lblNum != null ? `<div class="off-num">${lblNum}</div>` : ''}
                </div>
                <div class="off-qr"><img src="${dataUrl}" alt="QR" /></div>
              </div>
            `;
          } else {
            card = `
              <div class="lbl">
                <div class="qr"><img src="${dataUrl}" alt="QR" /></div>
                <div class="txt">
                  <div class="op">OP ${escapeHtml(row.op)}</div>
                  ${row.sap ? `<div class="sap">SAP: ${escapeHtml(row.sap)}</div>` : ''}
                  ${row.cliente ? `<div class="cli">${escapeHtml(row.cliente)}</div>` : ''}
                  ${row.desc ? `<div class="desc">${escapeHtml(row.desc)}</div>` : ''}
                  <div class="foot">
                    ${payload.u ? `<span><b>${payload.u}</b> u/${payload.emp || 'caja'}</span>` : ''}
                    ${row.ped > 0 ? `<span>Ped: ${row.ped}</span>` : ''}
                    ${lblNum != null ? `<span><b>#${lblNum}</b></span>` : ''}
                  </div>
                </div>
              </div>
            `;
          }

          if (printMode === 'a4-esquina') {
            labelsHtml.push(`<div class="a4-page"><div class="a4-scale">${card}</div></div>`);
          } else {
            labelsHtml.push(card);
          }
        }
      });
    });

    const pageCss =
      printMode === 'a4-esquina'
        ? `
          @page { size: A4 portrait; margin: 0; }
          html, body { margin: 0; padding: 0; width: 210mm; background: #fff; }
          .a4-page {
            position: relative;
            width: 210mm;
            height: 296mm;
            margin: 0;
            padding: 0;
            overflow: hidden;
            page-break-after: always;
            break-after: page;
          }
          .a4-page:last-child { page-break-after: auto; break-after: auto; }
          .a4-scale {
            position: absolute;
            top: ${offY}mm;
            left: ${offX}mm;
            width: ${widthMm}mm;
            height: ${heightMm}mm;
            transform-origin: top left;
            transform: scale(${scaleFactor});
          }
          .lbl, .lbl-of, .lbl-solo {
            width: ${widthMm}mm;
            height: ${heightMm}mm;
          }
        `
        : printMode === 'a4-grilla'
        ? `
          @page { size: A4 portrait; margin: 6mm; }
          html, body { margin: 0; padding: 0; background: #fff; }
          .grid-a4 {
            display: flex;
            flex-wrap: wrap;
            gap: 2mm;
            align-content: flex-start;
          }
          .lbl, .lbl-of, .lbl-solo {
            width: ${widthMm}mm;
            height: ${heightMm}mm;
            border: 0.25mm dashed #bbb;
            break-inside: avoid;
            page-break-inside: avoid;
          }
        `
        : `
          @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
          html, body { margin: 0; padding: 0; width: ${widthMm}mm; background: #fff; }
          .lbl, .lbl-of, .lbl-solo {
            width: ${widthMm}mm;
            height: ${heightMm}mm;
            page-break-after: always;
            break-after: page;
          }
          .lbl:last-child, .lbl-of:last-child, .lbl-solo:last-child { page-break-after: auto; break-after: auto; }
        `;

    const bodyContent =
      printMode === 'a4-grilla'
        ? `<div class="grid-a4">${labelsHtml.join('')}</div>`
        : labelsHtml.join('');

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Etiquetas QR</title>
      <style>
        * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        body { font-family: Arial, Helvetica, sans-serif; color: #000; }
        ${pageCss}
        .lbl {
          display: flex;
          flex-direction: ${isSquareLarge ? 'column' : 'row'};
          align-items: center;
          gap: ${isSmall ? '2mm' : '3mm'};
          padding: ${isSmall ? '1.5mm' : '2mm'};
          overflow: hidden;
        }
        .qr { flex: none; }
        .qr img { width: ${qrMm}mm; height: ${qrMm}mm; display: block; image-rendering: pixelated; }
        .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.8mm; }
        .op { font-size: ${isSmall ? '10pt' : '14pt'}; font-weight: 800; letter-spacing: 0.2px; }
        .sap { font-size: ${isSmall ? '8pt' : '10.5pt'}; font-weight: 700; font-family: monospace; }
        .cli { font-size: ${isSmall ? '6.5pt' : '8.5pt'}; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .desc { font-size: ${isSmall ? '6pt' : '8pt'}; line-height: 1.2; max-height: ${isSmall ? '16pt' : '30pt'}; overflow: hidden; }
        .foot { display: flex; gap: 6px; font-size: ${isSmall ? '6.5pt' : '8.5pt'}; margin-top: 1mm; }

        .lbl-of {
          display: flex;
          flex-direction: row;
          align-items: center;
          gap: ${isSmall ? '1.5mm' : '2.2mm'};
          padding: ${isSmall ? '1mm' : '1.5mm 2mm'};
          overflow: hidden;
        }
        .off-left {
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          line-height: 1.15;
        }
        .off-emp { font-size: ${isSmall ? '8.5pt' : '12pt'}; font-weight: 800; letter-spacing: 0.2px; }
        .off-cli { font-size: ${isSmall ? '5.4pt' : '6.8pt'}; font-weight: 600; margin-top: 0.2mm; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .off-cod { font-size: ${isSmall ? '6.5pt' : '8.6pt'}; font-weight: 700; margin-top: 1.1mm; white-space: nowrap; }
        .off-desc { font-size: ${isSmall ? '4.8pt' : '6pt'}; font-weight: 700; margin-top: 0.4mm; line-height: 1.12; max-height: ${isSmall ? '10.5pt' : '15pt'}; overflow: hidden; }
        .off-meta {
          display: inline-grid;
          grid-template-columns: auto auto;
          column-gap: 4px;
          row-gap: 0.25mm;
          margin-top: 1.1mm;
          font-size: ${isSmall ? '5.6pt' : '7.2pt'};
          font-weight: 700;
          text-align: left;
        }
        .off-k { text-align: right; }
        .off-lote { grid-column: 1 / -1; text-align: center; margin-top: 0.2mm; }
        .off-num { font-size: ${isSmall ? '6pt' : '7.6pt'}; font-weight: 700; margin-top: 1mm; }
        .off-qr { flex: none; display: flex; align-items: center; justify-content: center; }
        .off-qr img { width: ${qrOfMm}mm; height: ${qrOfMm}mm; display: block; image-rendering: pixelated; }

        .lbl-solo {
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 1mm;
          overflow: hidden;
        }
        .lbl-solo img {
          width: ${qrSoloMm}mm;
          height: ${qrSoloMm}mm;
          display: block;
          image-rendering: pixelated;
        }
      </style>
    </head><body>${bodyContent}</body></html>`;

    const fr = document.createElement('iframe');
    fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(fr);
    const d = fr.contentWindow?.document;
    if (d) {
      d.open();
      d.write(html);
      d.close();
      setTimeout(() => {
        fr.contentWindow?.focus();
        fr.contentWindow?.print();
        setTimeout(() => fr.remove(), 2500);
      }, 300);
    }
  };

  const handleExportZDesignExcel = (exportAll: boolean) => {
    const source = exportAll ? flatRows : rowsToOutput;
    if (!source.length) {
      onToast('error', 'No hay datos del catálogo para exportar');
      return;
    }

    const data = source.map((row) => {
      const payload = buildPayloadForRow(row);
      return {
        OP: row.op,
        SAP: row.sap,
        MODELO: row.modelo,
        DESCRIPCION: row.desc,
        CLIENTE: row.cliente,
        PEDIDO: row.ped || 0,
        UNID_EMPAQUE: payload.u || '',
        EMPAQUE: payload.emp || '',
        QR_DATA: buildQrString(payload),
      };
    });

    const ws = XLSX.utils.json_to_sheet(data);
    ws['!cols'] = [
      { wch: 14 },
      { wch: 14 },
      { wch: 18 },
      { wch: 36 },
      { wch: 24 },
      { wch: 10 },
      { wch: 12 },
      { wch: 10 },
      { wch: 40 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Catalogo_QR');
    XLSX.writeFile(wb, `catalogo_qr_zdesign_${hoy()}.xlsx`);
    onToast(
      'ok',
      `Excel para ZebraDesigner exportado (${data.length} fila${data.length !== 1 ? 's' : ''})`
    );
  };

  const handleDownloadZpl = () => {
    if (!rowsToOutput.length) {
      onToast('error', 'Selecciona al menos una OP');
      return;
    }
    const numCopies = Math.min(50, Math.max(1, parseInt(copies, 10) || 1));
    const blocks: string[] = [];
    rowsToOutput.forEach((row) => {
      const payload = buildPayloadForRow(row);
      const qrStr = buildQrString(payload);
      rangeNumbers.forEach((lblNum) => {
        blocks.push(
          buildZplLabel(payload, qrStr, sizeId, numCopies, resolvedDims, {
            soloQr: formatMode === 'solo-qr',
            labelNum: lblNum ?? undefined,
          })
        );
      });
    });
    const zpl = blocks.join('\n\n');

    const blob = new Blob([zpl], { type: 'text/plain;charset=utf-8' });
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u;
    a.download = `etiquetas_zebra_${hoy()}.zpl`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 3000);
    onToast('ok', `Archivo .zpl descargado (${blocks.length} etiqueta(s))`);
  };

  const handleCopyQrText = async () => {
    if (!activeQrData) {
      onToast('error', 'Selecciona una OP del catálogo');
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(activeQrData);
      } else {
        const ta = document.createElement('textarea');
        ta.value = activeQrData;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      onToast('ok', `Texto QR copiado (${activeRow?.op || ''}) — pégalo en zDesign`);
    } catch {
      onToast('error', 'No se pudo copiar automáticamente; selecciona el texto azul "QR:"');
    }
  };

  const handleDownloadQrPng = async () => {
    if (!activeRow || !activeQrData) {
      onToast('error', 'Selecciona una OP del catálogo');
      return;
    }
    try {
      const url = await QRCode.toDataURL(activeQrData, {
        width: 480,
        margin: 2,
        errorCorrectionLevel: 'M',
      });
      const safeOp = activeRow.op.replace(/[^a-zA-Z0-9_-]/g, '_');
      const a = document.createElement('a');
      a.href = url;
      a.download = `QR_OP_${safeOp}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      onToast('ok', `Imagen QR_OP_${safeOp}.png descargada`);
    } catch {
      onToast('error', 'No se pudo generar la imagen PNG del QR');
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.7)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px',
      }}
    >
      <div
        className="card"
        style={{
          maxWidth: '940px',
          width: '100%',
          maxHeight: '92vh',
          overflowY: 'auto',
          background: 'var(--panel)',
          borderRadius: '16px',
          padding: '18px 20px',
          margin: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
            marginBottom: '12px',
          }}
        >
          <div>
            <div className="sec" style={{ margin: 0, fontSize: '1.1rem' }}>
              🏷️ Etiquetas QR desde el Catálogo (Zebra / zDesign)
            </div>
            <div className="info" style={{ fontSize: '0.8rem', marginTop: '2px' }}>
              Genera QRs con OP, SAP y pedido para imprimir directo o conectar a ZebraDesigner (zDesign).
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="btn-s"
              onClick={() => setShowGuide((v) => !v)}
              style={{
                minHeight: '34px',
                padding: '4px 10px',
                borderColor: showGuide ? 'var(--blue)' : undefined,
                color: showGuide ? 'var(--blue)' : undefined,
              }}
            >
              {showGuide ? 'Ocultar guía zDesign' : '📘 Guía zDesign Básico'}
            </button>
            <button
              type="button"
              className="btn-s"
              onClick={onClose}
              style={{ minHeight: '34px', padding: '4px 12px' }}
            >
              Cerrar
            </button>
          </div>
        </div>

        {showGuide && (
          <div
            style={{
              background: 'var(--alt)',
              border: '1px solid var(--blue)',
              borderRadius: '12px',
              padding: '12px 14px',
              marginBottom: '14px',
              fontSize: '0.83rem',
              lineHeight: 1.5,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--blue)', marginBottom: '6px' }}>
              Cómo imprimir desde el Catálogo usando ZebraDesigner Básico (sin base de datos):
            </div>
            <p style={{ margin: '0 0 8px', color: 'var(--muted)' }}>
              ZebraDesigner Básico (Essentials) no incluye conexión a Excel. Puedes imprimir sin pagar licencia usando cualquiera de estas 3 formas:
            </p>
            <ol style={{ margin: 0, paddingLeft: '18px' }}>
              <li>
                <strong>Opción 1 — Imprimir directo desde aquí (ya pre-calibrado para tu Zebra):</strong> Usa el modo <em>Zebra A4 esquina sup. izq.</em> con <strong>Escala 35%</strong> (sin márgenes). En el diálogo de Chrome deja la escala en <strong>Predeterminado (100%)</strong> y pulsa Imprimir — ya sale en el tamaño correcto sin ajustar nada cada vez. (Si configuras el tamaño exacto del rollo en el driver de Windows, puedes cambiar a <em>Rollo directo mm</em>.)
              </li>
              <li>
                <strong>Opción 2 — Usar tu plantilla en ZebraDesigner Básico:</strong> Selecciona la OP y pulsa <strong>📋 Copiar texto QR</strong> para pegarlo en un objeto <em>Código QR → Datos fijos</em> dentro de zDesign, o pulsa <strong>🖼️ Descargar PNG</strong> para insertar la imagen del QR directo en tu etiqueta.
              </li>
              <li>
                <strong>Opción 3 — Archivo .ZPL (máxima nitidez):</strong> Pulsa <strong>⚡ .ZPL</strong> y envíalo a la impresora con la herramienta gratuita <em>Zebra Setup Utilities → Open Communication / Send File</em>.
              </li>
            </ol>
          </div>
        )}

        {!flatRows.length ? (
          <div className="empty">
            No hay OPs en el catálogo todavía. Actualiza desde Supabase o importa el Excel del catálogo primero.
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))',
              gap: '14px',
              alignItems: 'start',
            }}
          >
            {/* Left column: Search & Catalog list */}
            <div>
              <div className="field" style={{ marginBottom: '8px' }}>
                <label>Buscar en catálogo ({flatRows.length} items)</label>
                <input
                  type="text"
                  placeholder="OP, SAP, cliente o descripción..."
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  style={{ minHeight: '40px' }}
                />
              </div>

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.78rem',
                  color: 'var(--muted)',
                  marginBottom: '6px',
                }}
              >
                <span>Seleccionados: <b>{selectedKeys.length}</b></span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn-s"
                    style={{ minHeight: '26px', padding: '2px 8px', fontSize: '0.74rem' }}
                    onClick={() => setSelectedKeys(filtradas.map((r) => r.key))}
                  >
                    Marcar visibles
                  </button>
                  <button
                    type="button"
                    className="btn-s"
                    style={{ minHeight: '26px', padding: '2px 8px', fontSize: '0.74rem' }}
                    onClick={() => setSelectedKeys([])}
                  >
                    Limpiar
                  </button>
                </div>
              </div>

              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: '10px',
                  maxHeight: '300px',
                  overflowY: 'auto',
                  background: 'var(--field)',
                }}
              >
                {filtradas.map((r) => {
                  const checked = selectedKeys.includes(r.key);
                  const isActive = activeRow?.key === r.key;
                  return (
                    <div
                      key={r.key}
                      onClick={() => setActiveKey(r.key)}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px',
                        padding: '8px 10px',
                        borderBottom: '1px solid var(--border)',
                        cursor: 'pointer',
                        background: isActive ? 'var(--amber-soft)' : undefined,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(r.key)}
                        onClick={(e) => e.stopPropagation()}
                        style={{
                          width: '18px',
                          height: '18px',
                          minHeight: '18px',
                          marginTop: '2px',
                          accentColor: 'var(--amber)',
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0, fontSize: '0.82rem' }}>
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span className="mono" style={{ fontWeight: 700, color: 'var(--op-tx)' }}>
                            {r.op}
                          </span>
                          {r.sap && (
                            <span className="mono" style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>
                              SAP {r.sap}
                            </span>
                          )}
                          {r.ped > 0 && (
                            <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--green)' }}>
                              {r.ped} u
                            </span>
                          )}
                        </div>
                        <div style={{ color: 'var(--text)', fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {r.desc || '—'}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>
                          {r.cliente}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right column: Label options + Live QR Preview */}
            <div>
              <div className="field" style={{ marginBottom: '8px' }}>
                <label>Diseño de etiqueta</label>
                <select
                  value={formatMode}
                  onChange={(e) => setFormatMode(e.target.value as LabelFormatMode)}
                  style={{ minHeight: '40px', fontSize: '0.85rem', fontWeight: 700 }}
                >
                  <option value="oficina-qr">Formato Oficina (Exituno) + QR</option>
                  <option value="solo-qr">Solo QR (únicamente código QR)</option>
                  <option value="estandar">Estándar (OP / SAP / Cliente)</option>
                </select>
              </div>

              <div className="row2" style={{ gap: '8px' }}>
                <div className="field" style={{ marginBottom: '8px' }}>
                  <label>Tamaño etiqueta</label>
                  <select
                    value={sizeId}
                    onChange={(e) => setSizeId(e.target.value as LabelSizeId)}
                    style={{ minHeight: '40px', fontSize: '0.85rem' }}
                  >
                    {Object.values(LABEL_SIZES).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: '8px' }}>
                  <label>Copias por número</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    className="mono"
                    value={copies}
                    onChange={(e) => setCopies(e.target.value)}
                    style={{ minHeight: '40px' }}
                  />
                </div>
              </div>

              {sizeId === 'custom' && (
                <div className="row2" style={{ gap: '8px' }}>
                  <div className="field" style={{ marginBottom: '8px' }}>
                    <label>Ancho etiqueta (mm)</label>
                    <input
                      type="number"
                      min="25"
                      max="200"
                      className="mono"
                      value={customW}
                      onChange={(e) => setCustomW(e.target.value)}
                      style={{ minHeight: '38px' }}
                    />
                  </div>
                  <div className="field" style={{ marginBottom: '8px' }}>
                    <label>Alto etiqueta (mm)</label>
                    <input
                      type="number"
                      min="20"
                      max="200"
                      className="mono"
                      value={customH}
                      onChange={(e) => setCustomH(e.target.value)}
                      style={{ minHeight: '38px' }}
                    />
                  </div>
                </div>
              )}

              {/* Range of label numbers */}
              <div
                style={{
                  background: 'var(--alt)',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  padding: '8px 10px',
                  marginBottom: '8px',
                }}
              >
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '0.8rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    marginBottom: usarRango ? '6px' : 0,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={usarRango}
                    onChange={(e) => setUsarRango(e.target.checked)}
                    style={{ width: '16px', height: '16px', minHeight: '16px', accentColor: 'var(--amber)' }}
                  />
                  <span>Numerar etiquetas por rango (N° de caja / bulto)</span>
                </label>
                {usarRango && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: '0.72rem' }}>Desde N°</label>
                      <input
                        type="number"
                        min="0"
                        max="99999"
                        className="mono"
                        value={rangoDesde}
                        onChange={(e) => setRangoDesde(e.target.value)}
                        style={{ minHeight: '34px', fontSize: '0.85rem' }}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: '0.72rem' }}>Hasta N°</label>
                      <input
                        type="number"
                        min="0"
                        max="99999"
                        className="mono"
                        value={rangoHasta}
                        onChange={(e) => setRangoHasta(e.target.value)}
                        style={{ minHeight: '34px', fontSize: '0.85rem' }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {formatMode === 'oficina-qr' && (
                <div className="row2" style={{ gap: '8px' }}>
                  <div className="field" style={{ marginBottom: '8px' }}>
                    <label>Fecha en etiqueta</label>
                    <input
                      type="date"
                      value={fechaEtiq}
                      onChange={(e) => setFechaEtiq(e.target.value)}
                      style={{ minHeight: '38px', fontSize: '0.84rem' }}
                    />
                  </div>
                  <div className="field" style={{ marginBottom: '8px' }}>
                    <label>Lote / Iniciales (opcional)</label>
                    <input
                      type="text"
                      className="mono"
                      placeholder="Ej. AA / BB  JTE"
                      value={loteTexto}
                      onChange={(e) => setLoteTexto(e.target.value)}
                      style={{ minHeight: '38px', fontSize: '0.84rem' }}
                    />
                  </div>
                </div>
              )}

              <div className="field" style={{ marginBottom: '8px' }}>
                <label>Modo de impresión en navegador</label>
                <select
                  value={printMode}
                  onChange={(e) => setPrintMode(e.target.value as PrintMode)}
                  style={{ minHeight: '38px', fontSize: '0.84rem' }}
                >
                  <option value="a4-esquina">Zebra — A4 esquina sup. izq. (auto-escala, sin márgenes)</option>
                  <option value="rollo">Rollo térmico directo (tamaño exacto mm)</option>
                  <option value="a4-grilla">Hoja A4 completa (varias etiquetas por hoja)</option>
                </select>
              </div>

              {printMode === 'a4-esquina' && (
                <div
                  style={{
                    background: 'var(--alt)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    padding: '8px 10px',
                    marginBottom: '8px',
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: '0.72rem' }}>Escala (%)</label>
                      <input
                        type="number"
                        min="10"
                        max="200"
                        className="mono"
                        value={scalePct}
                        onChange={(e) => setScalePct(e.target.value)}
                        style={{ minHeight: '34px', fontSize: '0.84rem' }}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: '0.72rem' }}>Mover X (mm)</label>
                      <input
                        type="number"
                        min="-20"
                        max="80"
                        className="mono"
                        value={offsetX}
                        onChange={(e) => setOffsetX(e.target.value)}
                        style={{ minHeight: '34px', fontSize: '0.84rem' }}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label style={{ fontSize: '0.72rem' }}>Mover Y (mm)</label>
                      <input
                        type="number"
                        min="-20"
                        max="80"
                        className="mono"
                        value={offsetY}
                        onChange={(e) => setOffsetY(e.target.value)}
                        style={{ minHeight: '34px', fontSize: '0.84rem' }}
                      />
                    </div>
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--muted)', marginTop: '5px' }}>
                    Deja Chrome en Escala <b>Predeterminado (100%)</b> — la etiqueta ya se imprime en la esquina sup. izquierda al <b>{Math.min(200, Math.max(10, Number(scalePct) || 35))}%</b> y sin márgenes.
                  </div>
                </div>
              )}

              <div className="row2" style={{ gap: '8px' }}>
                <div className="field" style={{ marginBottom: '8px' }}>
                  <label>{formatMode === 'oficina-qr' ? 'CANT (UND por etiqueta)' : 'Unid. x empaque en QR'}</label>
                  <input
                    type="number"
                    min="0"
                    className="mono"
                    placeholder="Ej. 200"
                    value={unidEmp}
                    onChange={(e) => setUnidEmp(e.target.value)}
                    style={{ minHeight: '40px' }}
                  />
                </div>
                <div className="field" style={{ marginBottom: '8px' }}>
                  <label>Empaque en QR</label>
                  <select
                    value={empaque}
                    onChange={(e) => setEmpaque(e.target.value as 'caja' | 'paquete')}
                    style={{ minHeight: '40px', fontSize: '0.85rem' }}
                  >
                    <option value="caja">Caja</option>
                    <option value="paquete">Paquete</option>
                  </select>
                </div>
              </div>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                  marginBottom: '10px',
                }}
              >
                <input
                  type="checkbox"
                  checked={incluirPed}
                  onChange={(e) => setIncluirPed(e.target.checked)}
                  style={{ width: '16px', height: '16px', minHeight: '16px', accentColor: 'var(--amber)' }}
                />
                <span>Incluir cantidad pedida dentro del código QR</span>
              </label>

              {/* Preview Box */}
              {activeRow && (
                <div
                  style={{
                    background: '#FFFFFF',
                    color: '#111111',
                    border: '2px dashed #CBD5E0',
                    borderRadius: '10px',
                    padding: '10px 12px',
                    marginBottom: '10px',
                  }}
                >
                  {formatMode === 'solo-qr' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                      {previewUrl && (
                        <img
                          src={previewUrl}
                          alt="Vista previa Solo QR"
                          style={{ width: '115px', height: '115px', display: 'block' }}
                        />
                      )}
                      <div className="mono" style={{ fontSize: '0.68rem', color: '#2B6CB0', wordBreak: 'break-all', textAlign: 'center' }}>
                        QR: {activeQrData}
                      </div>
                    </div>
                  ) : formatMode === 'oficina-qr' ? (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{ flex: 1, minWidth: 0, textAlign: 'center', lineHeight: 1.2 }}>
                          <div style={{ fontSize: '0.96rem', fontWeight: 800 }}>EXITUNO S.A.C.</div>
                          {activeRow.cliente && (
                            <div style={{ fontSize: '0.64rem', fontWeight: 600, color: '#2D3748' }}>
                              {activeRow.cliente}
                            </div>
                          )}
                          <div style={{ fontSize: '0.76rem', fontWeight: 700, marginTop: '4px' }}>
                            COD EXITUNO: <span className="mono">{activeRow.sap || '—'}</span>
                          </div>
                          {activeRow.desc && (
                            <div style={{ fontSize: '0.62rem', fontWeight: 700, color: '#2D3748', marginTop: '1px' }}>
                              {activeRow.desc}
                            </div>
                          )}
                          <div
                            style={{
                              display: 'inline-grid',
                              gridTemplateColumns: 'auto auto',
                              columnGap: '6px',
                              marginTop: '4px',
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              textAlign: 'left',
                            }}
                          >
                            <span style={{ textAlign: 'right' }}>OP:</span>
                            <span className="mono">{activeRow.op}</span>
                            <span style={{ textAlign: 'right' }}>FECHA:</span>
                            <span>{fmtFechaDmy(fechaEtiq || hoy())}</span>
                            <span style={{ textAlign: 'right' }}>CANT:</span>
                            <span>{parseInt(unidEmp, 10) > 0 ? `${parseInt(unidEmp, 10)}   UND` : '—   UND'}</span>
                            {loteTexto.trim() && (
                              <span style={{ gridColumn: '1 / -1', textAlign: 'center', marginTop: '1px' }}>
                                {loteTexto.trim()}
                              </span>
                            )}
                          </div>
                          {rangeNumbers[0] != null && (
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, marginTop: '4px' }}>
                              {rangeNumbers[0]}
                            </div>
                          )}
                        </div>
                        {previewUrl && (
                          <img
                            src={previewUrl}
                            alt="Vista previa QR"
                            style={{ width: '98px', height: '98px', flex: 'none', display: 'block' }}
                          />
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: '0.65rem', color: '#2B6CB0', marginTop: '5px', wordBreak: 'break-all' }}>
                        QR: {activeQrData}
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      {previewUrl && (
                        <img
                          src={previewUrl}
                          alt="Vista previa QR"
                          style={{ width: '105px', height: '105px', flex: 'none', display: 'block' }}
                        />
                      )}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="mono" style={{ fontSize: '1.05rem', fontWeight: 800 }}>
                          OP {activeRow.op}
                        </div>
                        {activeRow.sap && (
                          <div className="mono" style={{ fontSize: '0.85rem', fontWeight: 700, color: '#2D3748' }}>
                            SAP: {activeRow.sap}
                          </div>
                        )}
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#2D3748', marginTop: '2px' }}>
                          {activeRow.cliente}
                        </div>
                        <div style={{ fontSize: '0.74rem', color: '#4A5568', lineHeight: 1.25 }}>
                          {activeRow.desc}
                        </div>
                        <div
                          className="mono"
                          style={{
                            fontSize: '0.68rem',
                            color: '#2B6CB0',
                            marginTop: '4px',
                            wordBreak: 'break-all',
                          }}
                        >
                          QR: {activeQrData}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Actions */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ minHeight: '42px', fontSize: '0.92rem' }}
                  onClick={handlePrintLabels}
                >
                  🖨️ Imprimir {rowsToOutput.length * rangeNumbers.length * Math.min(50, Math.max(1, parseInt(copies, 10) || 1))} etiqueta(s)
                  {usarRango && rangeNumbers[0] != null
                    ? ` (N° ${rangeNumbers[0]} al ${rangeNumbers[rangeNumbers.length - 1]})`
                    : ''}{' '}
                  · {resolvedDims.widthMm}×{resolvedDims.heightMm}mm
                </button>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-s"
                    style={{ flex: 1 }}
                    onClick={handleCopyQrText}
                    title="Copia el texto del QR para pegarlo como Datos fijos en ZebraDesigner Básico"
                  >
                    📋 Copiar texto QR
                  </button>
                  <button
                    type="button"
                    className="btn-s"
                    style={{ flex: 1 }}
                    onClick={handleDownloadQrPng}
                    title="Descarga la imagen PNG del QR para insertarla en tu diseño de ZebraDesigner Básico"
                  >
                    🖼️ Descargar PNG
                  </button>
                  <button
                    type="button"
                    className="btn-s"
                    onClick={handleDownloadZpl}
                    title="Archivo .ZPL directo para enviar con Zebra Setup Utilities"
                  >
                    ⚡ .ZPL
                  </button>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-s"
                    style={{ flex: 1, fontSize: '0.78rem' }}
                    onClick={() => handleExportZDesignExcel(false)}
                    title="Excel con columna QR_DATA (solo seleccionado)"
                  >
                    📊 Excel (Selec.)
                  </button>
                  <button
                    type="button"
                    className="btn-s"
                    style={{ flex: 1, fontSize: '0.78rem' }}
                    onClick={() => handleExportZDesignExcel(true)}
                    title="Excel con todo el catálogo y columna QR_DATA"
                  >
                    📚 Excel (Todo)
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
