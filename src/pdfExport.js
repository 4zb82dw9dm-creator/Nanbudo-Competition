const JSPDF_URL = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/3.0.3/jspdf.umd.min.js";
const FONT_REGULAR_URL = `${import.meta.env.BASE_URL}assets/DejaVuSans.ttf`;
const FONT_BOLD_URL = `${import.meta.env.BASE_URL}assets/DejaVuSans-Bold.ttf`;

let jsPdfPromise;

function loadJsPdf() {
  if (globalThis.jspdf?.jsPDF) return Promise.resolve(globalThis.jspdf.jsPDF);
  if (jsPdfPromise) return jsPdfPromise;

  jsPdfPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = JSPDF_URL;
    script.async = true;
    script.onload = () => globalThis.jspdf?.jsPDF
      ? resolve(globalThis.jspdf.jsPDF)
      : reject(new Error("jsPDF ne s'est pas initialisé"));
    script.onerror = () => reject(new Error("jsPDF est inaccessible"));
    document.head.appendChild(script);
  });
  return jsPdfPromise;
}

async function fontAsBinaryString(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let value = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return value;
}

function triggerDownload(pdf, filename) {
  const url = URL.createObjectURL(pdf.output("blob"));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function openPdfInWindow(pdf, previewWindow) {
  const url = URL.createObjectURL(pdf.output("blob"));

  // Keep the application's current tab untouched. Instead of navigating the
  // popup itself to the blob URL (which Safari/iPadOS can occasionally reuse in
  // the opener), render the PDF inside the already-created independent tab.
  previewWindow.document.open();
  previewWindow.document.write(`<!doctype html>
    <html lang="fr">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Résultats PDF</title>
        <style>
          html, body { margin: 0; width: 100%; height: 100%; background: #fff; }
          iframe { border: 0; width: 100%; height: 100%; display: block; }
        </style>
      </head>
      <body><iframe src="${url}" title="Résultats PDF"></iframe></body>
    </html>`);
  previewWindow.document.close();
  previewWindow.focus();

  setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
}

async function createPdf(orientation = "portrait") {
  const [jsPDF, regularFont, boldFont] = await Promise.all([
    loadJsPdf(),
    fontAsBinaryString(FONT_REGULAR_URL),
    fontAsBinaryString(FONT_BOLD_URL),
  ]);
  const pdf = new jsPDF({ orientation, unit: "pt", format: "a4", compress: true });
  pdf.addFileToVFS("DejaVuSans.ttf", regularFont);
  pdf.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
  pdf.addFileToVFS("DejaVuSans-Bold.ttf", boldFont);
  pdf.addFont("DejaVuSans-Bold.ttf", "DejaVuSans", "bold");
  return pdf;
}

function drawResults(pdf, document) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 42;
  const bottomMargin = 42;
  let y;

  const header = () => {
    y = 55;
    pdf.setTextColor(25, 25, 25);
    pdf.setFont("DejaVuSans", "bold");
    pdf.setFontSize(19);
    pdf.text(document.title, margin, y);
    y += 25;
    pdf.setFont("DejaVuSans", "normal");
    pdf.setFontSize(12.5);
    pdf.text(document.subtitle, margin, y);
    y += 17;
    pdf.setDrawColor(210, 210, 210);
    pdf.setLineWidth(0.6);
    pdf.line(margin, y, pageWidth - margin, y);
    y += 27;
  };

  header();
  if (!document.categories.length) {
    pdf.setFontSize(11.5);
    pdf.text(document.emptyMessage, margin, y);
    return;
  }

  document.categories.forEach((category) => {
    const titleLines = pdf.splitTextToSize(category.title, pageWidth - margin * 2);
    const blockHeight = titleLines.length * 17 + category.rankings.length * 19 + 28;
    if (y + blockHeight > pageHeight - bottomMargin) {
      pdf.addPage();
      header();
    }

    pdf.setFont("DejaVuSans", "bold");
    pdf.setFontSize(13.5);
    pdf.text(titleLines, margin, y);
    y += titleLines.length * 17 + 11;
    category.rankings.forEach(({ label, name }) => {
      pdf.setFontSize(11.5);
      pdf.setFont("DejaVuSans", "bold");
      pdf.text(label, margin + 8, y);
      const nameX = margin + 8 + pdf.getTextWidth(label) + 6;
      pdf.setFont("DejaVuSans", "normal");
      pdf.text(name, nameX, y);
      y += 19;
    });
    y += 24;
  });
}

function drawLegacyLines(pdf, lines) {
  const margin = 36;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  let y = margin;
  pdf.setFont("DejaVuSans", "normal");
  pdf.setFontSize(9);
  lines.forEach((line) => {
    const wrapped = pdf.splitTextToSize(String(line), pageWidth - margin * 2);
    if (y + wrapped.length * 12 > pageHeight - margin) {
      pdf.addPage();
      y = margin;
    }
    pdf.text(wrapped, margin, y);
    y += Math.max(1, wrapped.length) * 12;
  });
}

export async function downloadPdfWithDejaVu({
  document: pdfDocument,
  lines,
  filename,
  landscape = false,
  openInNewWindow = false,
}) {
  let previewWindow = null;

  if (openInNewWindow) {
    // Open synchronously while we are still inside the user's click event.
    // This is required by Safari/iPadOS to avoid popup blocking after awaits.
    previewWindow = window.open("", "_blank");
    if (previewWindow) {
      previewWindow.document.open();
      previewWindow.document.write(`<!doctype html><html lang="fr"><head><meta charset="UTF-8"><title>Préparation du PDF</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;padding:24px"><p>Préparation du PDF…</p></body></html>`);
      previewWindow.document.close();
    }
  }

  try {
    const pdf = await createPdf(landscape ? "landscape" : "portrait");
    if (pdfDocument) drawResults(pdf, pdfDocument);
    else drawLegacyLines(pdf, lines || []);

    if (previewWindow && !previewWindow.closed) {
      openPdfInWindow(pdf, previewWindow);
    } else {
      triggerDownload(pdf, filename);
      if (openInNewWindow) {
        window.alert("Le nouvel onglet a été bloqué. Autorisez les fenêtres surgissantes pour ouvrir le PDF sans quitter la page.");
      }
    }
  } catch (error) {
    console.error("Échec de la génération du PDF", error);
    if (previewWindow && !previewWindow.closed) previewWindow.close();
    window.alert("Impossible de générer le PDF. Vérifiez la connexion et la présence des fontes DejaVuSans normale et bold dans public/assets.");
  }
}

export async function createPlanningPdfFile({title, subtitle, phases, filename}) {
  const pdf = await createPdf("landscape");
  const w=pdf.internal.pageSize.getWidth(), h=pdf.internal.pageSize.getHeight();
  const margin=24, gap=8;
  let y;
  function header(label) {
    pdf.setFont("DejaVuSans","bold"); pdf.setFontSize(16); pdf.setTextColor(25);
    pdf.text(pdf.splitTextToSize(title,w-2*margin),margin,28);
    pdf.setFont("DejaVuSans","normal"); pdf.setFontSize(9);
    const titleLines=pdf.splitTextToSize(title,w-2*margin).length;
    y=32+titleLines*18;
    const sub=pdf.splitTextToSize(subtitle,w-2*margin); pdf.text(sub,margin,y); y+=sub.length*12+8;
    pdf.setFont("DejaVuSans","bold"); pdf.setFontSize(12);
    pdf.text(label,margin,y); y+=12;
  }
  phases.forEach((phase,index)=>{
    if(index) pdf.addPage();
    header(phase.title);
    const cols=phase.columns, cw=(w-2*margin-gap*(cols.length-1))/cols.length;
    pdf.setFontSize(9);
    const queues=cols.map(col=>col.cards.flatMap(card=>{
      pdf.setFont("DejaVuSans","bold");
      const heading=pdf.splitTextToSize(card.heading,cw-12).map(t=>({t,b:true}));
      pdf.setFont("DejaVuSans","normal");
      return [...heading,...card.lines.flatMap(line=>pdf.splitTextToSize(line,cw-12).map(t=>({t,b:false}))),{t:"",b:false}];
    }));
    do {
      cols.forEach((col,i)=>{
        const x=margin+i*(cw+gap);
        pdf.setFillColor(35,58,80); pdf.rect(x,y,cw,19,"F");
        pdf.setTextColor(255); pdf.setFont("DejaVuSans","bold"); pdf.setFontSize(10); pdf.text(col.title,x+6,y+13);
        let cy=y+32;
        while(queues[i].length && cy<h-52){
          const {t,b}=queues[i].shift();
          if(b){pdf.setFillColor(225,235,245);pdf.rect(x,cy-10,cw,13,"F");}
          pdf.setTextColor(25);pdf.setFont("DejaVuSans",b?"bold":"normal");pdf.setFontSize(9);pdf.text(t,x+6,cy);cy+=13;
        }
      });
      if(queues.some(q=>q.length)){pdf.addPage();header(phase.title+" · suite");}
      else break;
    } while(true);
    pdf.setFont("DejaVuSans","bold");pdf.setFontSize(10);pdf.setTextColor(25);
    pdf.text(phase.footer,margin,h-24);
  });
  return new File([pdf.output("blob")],filename,{type:"application/pdf"});
}
