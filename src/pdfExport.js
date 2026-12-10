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
  const margin=24, gap=10, bottom=h-46;
  const navy=[15,29,53], blue=[53,89,138], pale=[220,231,247], border=[174,190,211];
  const font=(size,bold=false)=>{pdf.setFont("DejaVuSans",bold?"bold":"normal");pdf.setFontSize(size);pdf.setTextColor(...navy);};
  const wrap=(value,width,size,bold=false)=>{font(size,bold);return pdf.splitTextToSize(String(value||""),width);};
  let y;
  function header(label) {
    const titles=wrap(title,w-2*margin,16,true);
    pdf.text(titles,margin,28);y=28+titles.length*19;
    const sub=wrap(subtitle,w-2*margin,9);pdf.text(sub,margin,y);y+=sub.length*12+7;
    font(12,true);pdf.text(label,margin,y);y+=10;
  }
  phases.forEach((phase,index)=>{
    if(index)pdf.addPage();
    header(phase.title);
    const cols=phase.columns,cw=(w-2*margin-gap*(cols.length-1))/cols.length;
    const queues=cols.map(col=>col.cards.map(card=>{
      const split=card.heading.indexOf(" · ");
      const time=split<0?card.heading:card.heading.slice(0,split);
      const category=split<0?"":card.heading.slice(split+3);
      const detail=String(card.lines[0]||"");
      const duration=detail.match(/ · (\d+ min)$/);
      const discipline=duration?detail.slice(0,-duration[0].length):detail;
      return {time,duration:duration?.[1]||"",category,discipline,rows:card.lines.slice(1).flatMap(line=>wrap(line,cw-28,8.5)),continued:false};
    }));
    do {
      cols.forEach((col,i)=>{
        const x=margin+i*(cw+gap);
        pdf.setFillColor(...blue);pdf.rect(x,y,cw,27,"F");
        font(12,true);pdf.setTextColor(255);pdf.text(col.title,x+cw/2,y+18,{align:"center"});
        let cy=y+35;
        const q=queues[i];
        while(q.length){
          const c=q[0], bx=x+3,bw=cw-6;
          const category=wrap(c.category+(c.continued?" (suite)":""),bw-16,10.5,true);
          const discipline=wrap(c.discipline,bw-16,9);
          const headH=27+category.length*13+discipline.length*12+17;
          const room=Math.floor((bottom-cy-headH-8)/12);
          if(room<0 || (c.rows.length && room<1))break;
          const rows=c.rows.splice(0,room);
          const bh=headH+rows.length*12+8;
          pdf.setFillColor(255,255,255);pdf.setDrawColor(...border);pdf.setLineWidth(0.7);
          pdf.rect(bx,cy,bw,bh,"FD");
          pdf.setFillColor(...pale);pdf.rect(bx+0.4,cy+0.4,bw-0.8,26,"F");
          font(11,true);pdf.text(c.time,bx+8,cy+17);
          font(9);pdf.text(c.duration,bx+bw-8,cy+17,{align:"right"});
          let ty=cy+41;
          font(10.5,true);pdf.text(category,bx+8,ty,{lineHeightFactor:13/10.5});ty+=category.length*13+3;
          font(9);pdf.text(discipline,bx+8,ty,{lineHeightFactor:12/9});ty+=discipline.length*12+3;
          if(rows.length){
            pdf.setDrawColor(...border);pdf.line(bx+8,ty-5,bx+bw-8,ty-5);
            font(8.5);
            rows.forEach(row=>{pdf.text(row,bx+8,ty+5);ty+=12;});
          }
          cy+=bh+8;
          if(c.rows.length){c.continued=true;break;}
          q.shift();
        }
      });
      if(queues.some(q=>q.length)){pdf.addPage();header(phase.title+" · suite");}
      else break;
    } while(true);
    font(10,true);pdf.setFillColor(...pale);pdf.rect(margin,h-35,w-2*margin,22,"F");
    pdf.text(phase.footer,margin+8,h-21);
  });
  return new File([pdf.output("blob")],filename,{type:"application/pdf"});
}
