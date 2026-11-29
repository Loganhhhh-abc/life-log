/* The Pages build packages the CSV exports into one JSON request. */
"use strict";

const $ = (id) => document.getElementById(id);
const model = window.LifeModel;
const dataset = { daily: [], runs: [], tasks: [], journal: [] };
const sourceNames = {daily:"每日记录", runs:"跑步记录", tasks:"任务", journal:"日记"};
let fieldCatalog = [];
let journalRows = [];
let taskState = "open";
let taskLimit = 14;
const loadErrors = [];
const defaultSelections = { daily: "mood", distribution: "phone", weekly: "distanceKm" };
let period = "7";
let view = "daily";
let rowLimit = 14;
let snapshot;
let completeWeeks = [];
let wakeTarget = "06:30";

function el(tag, className, text) {
  const child = document.createElement(tag);
  if (className) child.className = className;
  if (text !== undefined) child.textContent = text;
  return child;
}

function isoLocal() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0")].join("-");
}

function readCSV(source) {
  const text = source.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(field); field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += character;
  }
  if (quoted) throw new Error("CSV 引号未闭合");
  if (row.length || field) { row.push(field); rows.push(row); }
  const names = rows.shift() || [];
  if (!names.includes("date")) throw new Error("CSV 缺少日期列");
  return rows.filter((cells) => cells.some((value) => value !== ""))
    .map((cells) => Object.fromEntries(names.map((key, column) => [key, cells[column] ?? ""])));
}

function repository() {
  const configured = document.querySelector('meta[name="github-repository"]').content.trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(configured)) return configured;
  const hosted = window.location.hostname.match(/^([\w-]+)\.github\.io$/i);
  if (!hosted) return "";
  const path = window.location.pathname.split("/").filter(Boolean);
  const repo = path[0] && !path[0].includes(".html") ? path[0] : hosted[1] + ".github.io";
  return hosted[1] + "/" + repo;
}

function updateEntryLinks() {
  const repo = repository();
  const date = $("entry-date").value;
  const valid = Boolean(repo && date && $("entry-date").validity.valid);
  const link = $("run-link");
  if (valid) {
    const url = new URL("https://github.com/" + repo + "/issues/new");
    url.search = new URLSearchParams({template:"run.yml", title:"跑步记录 " + date, date}).toString();
    link.href = url.href;
    link.removeAttribute("aria-disabled");
    link.removeAttribute("title");
  } else {
    link.removeAttribute("href");
    link.setAttribute("aria-disabled","true");
    link.title = repo ? "请选择有效日期" : "发布至 GitHub Pages 后可填写记录";
  }
}

const number = (value) => value !== "" && value != null && Number.isFinite(Number(value)) ? Number(value) : null;
const displayNumber = (value, decimals = 1) => number(value) === null ? "—" :
  new Intl.NumberFormat("zh-CN",{maximumFractionDigits:decimals}).format(Number(value));
const shown = (value) => value === "" || value == null ? "—" : String(value);
const pct = (value) => number(value) === null ? "—" : String(Math.round(value * 100));
const shortDate = (str) => str.slice(5).replace("-","/");

function metric(label, value, unit, note) {
  const box = el("article","metric");
  const reading = el("div","metric-reading");
  reading.append(el("span","metric-value",value));
  if (unit) reading.append(el("span","metric-unit",unit));
  box.append(el("span","metric-label",label),reading,el("span","metric-note",note));
  return box;
}

function render() {
  const today = isoLocal();
  const from = period === "all" ? "" : model.shiftDate(today, 1 - Number(period));
  const to = period === "all" ? "" : today;
  snapshot = model.summarize(dataset.daily,dataset.runs,{from,to,wakeTarget});
  const all = model.summarize(dataset.daily,dataset.runs,{wakeTarget});
  completeWeeks = all.weekly.filter((row) => (!from || row.weekEnd >= from) && (!to || row.weekStart <= to));
  const stats = snapshot.stats;
  const inPeriod = row => (!from || row.date >= from) && (!to || row.date <= to);
  journalRows = dataset.journal.filter(inPeriod).sort((a,b)=>a.date.localeCompare(b.date) || Number(a.id)-Number(b.id));
  const dates = [...snapshot.daily,...snapshot.runs,...journalRows].map((row)=>row.date).sort();
  const range = from ? from + " 至 " + to : dates.length ? dates[0]+" 至 "+dates[dates.length-1] : "全部日期";
  $("date-range").textContent = range + " · " + snapshot.daily.length + " 天日常记录，" + journalRows.length + " 篇日记，" + stats.runCount + " 次跑步";
  const cards = [
    fieldActive("sleep_time") && fieldActive("wake_time") && metric("平均睡眠",displayNumber(stats.avgSleepHours),"小时","已填写入睡和起床的日期"),
    fieldActive("mood") && metric("平均" + fieldLabel("mood"),displayNumber(stats.avgMood),"/ 5","仅统计已评分的日期"),
    fieldActive("wake_time") && metric("起床达标率",pct(stats.wakeRate),"%",wakeTarget + " 前及准时 · " + stats.wakeOnTime + " / " + stats.wakeDays + " 天"),
    metric("累计跑量",stats.distanceDays ? displayNumber(stats.distanceKm,2) : "—","km",stats.runCount + " 次跑步记录")
  ];
  $("summary").replaceChildren(...cards.filter(Boolean));
  const fields = [
    ["有记录的日期",quantity(snapshot.daily.length,"天")], ["评分天数",quantity(stats.moodDays,"天"),"mood"],
    ["平均起床",model.formatClock(stats.avgWakeMinutes),"wake_time"],["起床达标天数",attended(stats.wakeOnTime,stats.wakeDays,"天"),"wake_time"],
    ["玩日",attended(stats.play,stats.play+stats.kept+stats.missed,"天"),"phone"],
    ["不玩日守约率",stats.phoneRate===null?"—":pct(stats.phoneRate)+"%（"+stats.kept+"/"+(stats.kept+stats.missed)+" 天）","phone"],
    [fieldLabel("review")+" · 完成天数",attended(stats.reviewDone,stats.reviewDays,"天"),"review"],
    [fieldLabel("review")+" · 完成率",stats.reviewRate===null?"—":pct(stats.reviewRate)+"%","review"],[fieldLabel("words")+" · 合计",attended(stats.words,stats.wordDays,"个"),"words"],
    [fieldLabel("mcdonalds"),attended(stats.mcdonalds,stats.mcdonaldsDays,"天"),"mcdonalds"],["跑步次数",quantity(stats.runCount,"次")],
    ["平均配速（含走）",stats.paceMinutes===null?"—":model.formatPace(stats.paceMinutes)+" 分/km"]
  ];
  $("summary-details").replaceChildren(...fields.filter(([, , id])=>!id || fieldActive(id)).map(([label,value])=>{
    const pair=el("div");pair.append(el("dt",null,label),el("dd",null,value));return pair;
  }));
  renderCharts();
  if (window.LifeCharts) {
    const chartRows = new Map(dataset.daily.filter(inPeriod).map(row=>[row.date,{...row}]));
    const chartFields = [...fieldCatalog];
    if ((fieldActive("sleep_time") && fieldActive("wake_time")) || snapshot.stats.sleepDays) {
      chartFields.push({id:"derived-sleep-hours",label:"睡眠时长",type:"number",unit:"小时"});
      for (const row of snapshot.daily) chartRows.get(row.date)["derived-sleep-hours"]=row.sleepHours;
    }
    chartFields.push({id:"derived-run-km",label:"跑步里程",type:"number",unit:"km",aggregate:"sum",min:0});
    for (const run of snapshot.runs) {
      if (run.distance_km === null) continue;
      const day=chartRows.get(run.date) || {date:run.date};
      day["derived-run-km"]=(day["derived-run-km"] || 0)+run.distance_km;
      chartRows.set(run.date,day);
    }
    window.LifeCharts.render($("field-charts"),{fields:chartFields,daily:[...chartRows.values()],from,to});
  } else {
    $("field-charts").textContent="图片导出暂未载入，可展开下方汇总图。";
  }
  renderHistory();
}

function fieldLabel(id) {
  return fieldCatalog.find(field => field.id === id)?.label || id;
}

function fieldActive(id) {
  return fieldCatalog.some(field => field.id === id && field.active !== false);
}

function makeChart(key,title,options,renderer,wide=false) {
  const card = el("article","chart-card" + (wide?" wide":""));
  const head = el("div","chart-head");
  const label = el("h3","",title);
  const select = el("select");
  select.setAttribute("aria-label",title+"指标");
  for (const [value,text] of options) {
    const option = el("option",null,text);
    option.value=value;
    select.append(option);
  }
  select.value=options.some(([id])=>id===defaultSelections[key])?defaultSelections[key]:options[0][0];
  head.append(label,select);
  const note = el("p","chart-note");
  const plot = el("div","plot");
  function update() {
    defaultSelections[key]=select.value;
    plot.replaceChildren();
    renderer(select.value,note,plot);
  }
  select.addEventListener("change",update);
  update();
  card.append(head,note,plot);
  return card;
}

function emptyChart(plot,message) {
  const area=el("div","empty-plot");
  area.append(el("span",null,message));
  plot.append(area);
}

function dailyChart(key,note,plot) {
  const mood = key === "mood";
  note.textContent = mood ? "按天查看心情评分（1–5 分）" : "每天实际起床时刻 · 虚线为目标 " + wakeTarget;
  const values=snapshot.daily.map(row=>({date:row.date,value:mood?number(row.mood):number(row.wakeMinutes)})).filter(row=>row.value!==null);
  if (!values.length) return emptyChart(plot,mood?"本期间尚无心情评分":"本期间尚无起床记录");
  trend(plot,values,{mode:"line",min:mood?1:undefined,max:mood?5:undefined,
    baseline:mood?null:model.clockMinutes(wakeTarget),format:mood?(n)=>displayNumber(n):model.formatClock,caption:note.textContent});
}

const distributionColors = {
  phone:["#477965","#c3dd7d","#c27f50"],
  review:["#477965","#c9d5cb"],
  mood:["#b77350","#d79f72","#dfc881","#a7bd73","#34705a"]
};

function distributionChart(key,note,plot) {
  const labels={phone:"玩日与不玩日记录占比",mood:"各心情分数的天数占比",review:"是否完成当日 15 分钟复习"};
  note.textContent=labels[key]+" · 忽略未填写日期";
  const points=snapshot.distributions[key];
  const sum=points.reduce((n,p)=>n+p.value,0);
  const legend=el("div","legend"), box=el("div","donut-layout"), ring=el("div","ring");
  let angle=0;
  const stops=points.filter(p=>p.value>0).map(p=>{
    const next=angle+p.value/sum*360;
    const chunk=distributionColors[key][points.indexOf(p)]+" "+angle+"deg "+next+"deg";
    angle=next;return chunk;
  });
  ring.style.background=stops.length?"conic-gradient("+stops.join(",")+")":"#e4ebe5";
  ring.setAttribute("aria-hidden","true");
  const center=el("div","ring-hole",String(sum));
  center.append(el("small",null,"已记录天数"));ring.append(center);
  points.forEach((point,index)=>{
    const item=el("div","legend-item"), dot=el("span","dot");
    dot.style.background=distributionColors[key][index%distributionColors[key].length];
    item.append(dot,el("span",null,point.label),
      el("strong",null,point.value+" 天"+(sum?" · "+Math.round(point.value/sum*100)+"%":"")));
    legend.append(item);
  });
  box.append(ring,legend);plot.append(box);
}

function weeklyChart(key,note,plot) {
  const distance=key==="distanceKm";
  const unit=distance?"km":"小时";
  note.textContent="周一至周日 · " + (distance?"完整自然周总跑量":"完整自然周平均睡眠时长") + "（"+unit+"）";
  const values=completeWeeks.filter(row=>(distance?row.distanceDays:row.sleepDays)>0)
    .map(row=>({date:row.weekStart,value:row[key]}));
  if (!values.length) return emptyChart(plot,distance?"本期间尚无跑步里程":"本期间尚无完整睡眠记录");
  trend(plot,values,{mode:"bar",min:0,format:(n)=>displayNumber(n,1),caption:note.textContent});
}

function renderCharts() {
  const daily = [["mood",fieldLabel("mood"),"mood"],["wake",fieldLabel("wake_time"),"wake_time"]].filter(([, , id])=>fieldActive(id));
  const distributions = ["phone","mood","review"].filter(fieldActive).map(id=>[id,fieldLabel(id)]);
  const weekly = [["distanceKm","总跑量"]];
  if (fieldActive("wake_time") && fieldActive("sleep_time")) weekly.push(["sleepHours","平均睡眠"]);
  const cards = [];
  if (daily.length) cards.push(makeChart("daily","每日趋势",daily,dailyChart));
  if (distributions.length) cards.push(makeChart("distribution","记录分布",distributions,distributionChart));
  cards.push(makeChart("weekly","每周趋势",weekly,weeklyChart,true));
  $("charts").replaceChildren(...cards);
}

function svgNode(name,attrs,text) {
  const node=document.createElementNS("http://www.w3.org/2000/svg",name);
  Object.entries(attrs).forEach(([key,value])=>node.setAttribute(key,String(value)));
  if (text!==undefined) node.textContent=text;
  return node;
}

function trend(container,rows,{mode,min,max,baseline=null,format,caption}) {
  const wide=mode==="bar";
  const width=wide?Math.max(350,Math.min(window.innerWidth-54,1050)):500;
  const height=wide?168:170, left=48, right=width-22, top=12, bottom=height-28;
  const svg=svgNode("svg",{viewBox:"0 0 "+width+" "+height,role:"img","aria-label":caption+"，"+rows.length+" 条有效数据"});
  let low=Infinity,high=-Infinity;
  for (const row of rows) { low=Math.min(low,row.value);high=Math.max(high,row.value); }
  if (baseline!==null) { low=Math.min(low,baseline);high=Math.max(high,baseline); }
  if (min===undefined && max===undefined) {
    const pad=Math.max(4,Math.ceil((high-low)*0.12));
    low=Math.max(0,low-pad);high=Math.min(1439,high+pad);
  } else {
    low=min??low;high=max??Math.max(high*1.1,1);
  }
  if (high<=low) high=low+1;
  const y=(n)=>bottom-(n-low)/(high-low)*(bottom-top);
  const times=rows.map(r=>Date.parse(r.date+"T00:00:00Z"));
  const dx=times[times.length-1]-times[0], inset=wide?12:4;
  const x=(i)=>dx?left+inset+(times[i]-times[0])/dx*(right-left-2*inset):(left+right)/2;
  for (const value of [low,(low+high)/2,high]) {
    const coord=y(value);
    svg.append(svgNode("line",{x1:left,y1:coord,x2:right,y2:coord,stroke:"#dce5dd","stroke-dasharray":"3 4"}),
      svgNode("text",{x:left-7,y:coord+4,"text-anchor":"end",class:"axis"},format(value)));
  }
  if (baseline!==null) svg.append(svgNode("line",{x1:left,x2:right,y1:y(baseline),y2:y(baseline),stroke:"#b4793a","stroke-dasharray":"6 3","stroke-width":2}));
  const visibleDots=rows.length<=60;
  let path="";
  const barPitch=dx?(right-left-2*inset)*(7*86400000)/dx:right-left;
  const barWidth=Math.max(.4,Math.min(27,barPitch*.65));
  rows.forEach((point,i)=>{
    let glyph;
    if (wide) {
      glyph=svgNode("rect",{x:x(i)-barWidth/2,y:y(point.value),width:barWidth,height:Math.max(1,bottom-y(point.value)),rx:Math.min(3,barWidth/2),fill:"#467b66"});
    } else {
      const gap=i===0||times[i]-times[i-1]>86400000;
      path+=(gap?"M":"L")+x(i).toFixed(2)+","+y(point.value).toFixed(2)+" ";
      if (visibleDots||gap) glyph=svgNode("circle",{cx:x(i),cy:y(point.value),r:visibleDots?3.5:2.1,fill:"#296d54",stroke:"white","stroke-width":1});
    }
    if (glyph) {
      glyph.append(svgNode("title",{},point.date+" · "+format(point.value)));
      svg.append(glyph);
    }
  });
  if (path) svg.append(svgNode("path",{d:path,fill:"none",stroke:"#296d54","stroke-width":2,"stroke-linejoin":"round","pointer-events":"none"}));
  // Only endpoints reliably fit at phone widths.
  for (const i of new Set([0,rows.length-1])) {
    svg.append(svgNode("text",{x:x(i),y:height-7,"text-anchor":rows.length===1?"middle":i===0?"start":"end",class:"axis"},shortDate(rows[i].date)));
  }
  container.append(svg);
}

function rowDetail(title,preview,fields,warning=false) {
  const details=el("details","history-row");
  const header=el("summary");
  header.append(el("span","day",title),el("span","preview",preview));
  if (warning) header.append(el("span","week-warning","玩日超过 4 天"));
  const values=el("dl","field-list");
  for (const [key,value] of fields) {
    const pair=el("div");
    pair.append(el("dt","",key),el("dd","",shown(value)));
    values.append(pair);
  }
  details.append(header,values);
  return details;
}

const quantity=(v,unit,digits=1)=>number(v)===null?"—":displayNumber(v,digits)+" "+unit;
const attended=(value,denominator,unit)=>denominator?quantity(value,unit):"—";

function dailyDetail(r) {
  const filled = fieldCatalog.filter(field => r[field.id] !== "" && r[field.id] != null);
  const details = filled.map(field=>[field.label + (field.active === false ? "（已停用）" : ""),
    String(r[field.id]) + (field.unit ? " " + field.unit : "")]);
  if (r.sleepHours !== null) details.push(["睡眠时长",quantity(r.sleepHours,"小时")]);
  if (r.wakeMinutes !== null) details.push(["起床达标",r.wakeMinutes<=model.clockMinutes(wakeTarget)?"是":"否"]);
  return rowDetail(r.date,filled.map(field=>field.label).slice(0,3).join(" · "),details);
}
function runDetail(r) {
  const preview=[quantity(r.distance_km,"km",2),quantity(r.total_min,"分钟")].filter(t=>t!=="—").join(" · ");
  return rowDetail(r.date,preview,[
    ["距离",quantity(r.distance_km,"km",2)],["总用时",quantity(r.total_min,"分钟")],["跑步时长",quantity(r.run_min,"分钟")],
    ["步行时长",quantity(r.walkMinutes,"分钟")],["全程配速（含走）",r.paceMinutes==null?"—":model.formatPace(r.paceMinutes)+" 分/km"],
    ["跑前心情",r.mood_before],["跑后心情",r.mood_after],["开始疲劳距离",quantity(r.tired_km,"km",2)],["身体信号",r.symptom],["备注",r.notes]
  ]);
}
function weeklyDetail(r) {
  const played=r.play+r.kept+r.missed;
  return rowDetail(r.weekStart,"至 "+r.weekEnd,[
    ["平均睡眠",quantity(r.sleepHours,"小时")],["平均心情",quantity(r.avgMood,"分")],["平均起床",model.formatClock(r.avgWakeMinutes)],["起床达标",r.wakeDays?r.earlyWakeDays+" / "+r.wakeDays+" 天":"—"],
    ["玩日",attended(r.play,played,"天")],["不玩日守住",attended(r.kept,played,"天")],["不玩日没守住",attended(r.missed,played,"天")],["复习达标",r.reviewDays?r.reviewDone+" / "+r.reviewDays+" 天":"—"],
    ["背单词",attended(r.words,r.wordDays,"个")],["麦当劳",attended(r.mcdonalds,r.mcdonaldsDays,"天")],["跑步次数",quantity(r.runCount,"次")],
    ["总跑量",attended(r.distanceKm,r.distanceDays,"km")],["全程平均配速（含走）",r.paceMinutes==null?"—":model.formatPace(r.paceMinutes)+" 分/km"]
  ],r.overPlayLimit);
}

function renderHistory() {
  const items = {weekly:completeWeeks, runs:snapshot.runs, daily:snapshot.daily, journal:journalRows}[view];
  const renderRow = {weekly:weeklyDetail, runs:runDetail, daily:dailyDetail, journal:journalDetail}[view];
  const count=items.length;
  $("history-count").textContent=view==="weekly"?count+" 个自然周（周一至周日）":count+" 条记录";
  const box=$("history-content");
  box.replaceChildren();
  if (!count) {
    const message=view==="weekly"?"本期间尚无周汇总。":"本期间尚无"+sourceNames[view]+"。";
    box.append(el("p","history-empty",message));
    return;
  }
  for (const entry of items.slice().reverse().slice(0,rowLimit)) box.append(renderRow(entry));
  if(count>rowLimit) {
    const more=el("button","more","再显示 "+Math.min(14,count-rowLimit)+" 条");more.type="button";
    more.addEventListener("click",()=>{rowLimit+=14;renderHistory();});
    box.append(more);
  }
}

function issueLink(row, label) {
  const repo=repository();
  if (!repo || !/^[1-9]\d*$/.test(row.id)) return null;
  const link=el("a","issue-link",label);
  link.href="https://github.com/"+repo+"/issues/"+row.id;
  return link;
}

function journalDetail(row) {
  const entry = el("article","journal-row");
  const header = el("header","record-heading");
  header.append(el("strong",null,row.date));
  const link = issueLink(row,"原记录");
  if (link) header.append(link);
  entry.append(header,el("p",null,row.text));
  return entry;
}

function renderTasks() {
  const labels = {open:"待办", done:"已做", cancelled:"已取消"};
  const rows=dataset.tasks.filter(row=>row.status===taskState).sort((a,b)=>
    (b.closed_date || b.date).localeCompare(a.closed_date || a.date) || Number(b.id)-Number(a.id));
  const container=$("task-content");
  container.replaceChildren();
  if (!rows.length) {
    container.append(el("p","history-empty",loadErrors.includes(sourceNames.tasks)?"任务数据读取失败。":"暂无"+labels[taskState]+"任务。"));
    return;
  }
  for (const row of rows.slice(0,taskLimit)) {
    const entry=el("article","task-row");
    const info=el("div");
    info.append(el("strong",null,row.title),el("small",null,row.closed_date
      ? (row.status==="done"?"完成于 ":"取消于 ")+row.closed_date : "记录于 "+row.date));
    entry.append(info);
    const link=issueLink(row,row.status==="open"?"打开或完成":"查看任务");
    if (link) entry.append(link);
    container.append(entry);
  }
  if (rows.length>taskLimit) {
    const more=el("button","more","再显示 "+Math.min(14,rows.length-taskLimit)+" 条");
    more.type="button";
    more.addEventListener("click",()=>{taskLimit+=14;renderTasks();});
    container.append(more);
  }
}

async function fetchData(path, asText=false) {
  const response = await fetch(path,{cache:"no-store"});
  if (!response.ok) throw new Error("HTTP "+response.status);
  return asText ? response.text() : response.json();
}

async function loadRecords() {
  let packaged;
  try { packaged = await fetchData("data/records.json"); }
  catch { /* A source checkout ships the CSVs directly. */ }
  await Promise.all(Object.keys(dataset).map(async key=>{
    try {
      const rows=packaged?.[key];
      dataset[key] = Array.isArray(rows) && rows.every(row=>typeof row?.date==="string")
        ? rows : readCSV(await fetchData("data/"+key+".csv",true));
    } catch { loadErrors.push(sourceNames[key]); }
  }));
}

async function loadCatalog() {
  try {
    const catalog=await fetchData("fields.json");
    if (!Array.isArray(catalog) || !catalog.every(f=>typeof f?.id==="string" && typeof f.label==="string")) {
      throw new Error("无效的记录项配置");
    }
    fieldCatalog=catalog;
  } catch { loadErrors.push("记录项配置"); }
}

async function start() {
  $("entry-date").value=isoLocal();
  try {
    const saved=localStorage.getItem("lifeLog.wakeTarget");
    if(model.clockMinutes(saved)!==null) wakeTarget=saved;
  } catch { /* Reading requires browser storage access. The default remains usable. */ }
  $("wake-target").value=wakeTarget;
  updateEntryLinks();
  $("entry-date").addEventListener("input",updateEntryLinks);
  for (const button of document.querySelectorAll("[data-task-state]")) button.addEventListener("click",()=>{
    taskState=button.dataset.taskState;
    taskLimit=14;
    for (const other of document.querySelectorAll("[data-task-state]")) other.setAttribute("aria-pressed",String(other===button));
    renderTasks();
  });
  for (const button of document.querySelectorAll("[data-period]")) button.addEventListener("click",()=>{
    period=button.dataset.period;rowLimit=14;
    for (const option of document.querySelectorAll("[data-period]")) option.setAttribute("aria-pressed",String(option===button));
    render();
  });
  for (const button of document.querySelectorAll("[data-view]")) button.addEventListener("click",()=>{
    view=button.dataset.view;rowLimit=14;
    for(const option of document.querySelectorAll("[data-view]")) option.setAttribute("aria-pressed",String(option===button));
    if(snapshot) renderHistory();
  });
  for (const link of document.querySelectorAll(".nav a")) link.addEventListener("click",()=>{
    for(const other of document.querySelectorAll(".nav a")) other.removeAttribute("aria-current");
    link.setAttribute("aria-current","location");
  });
  $("wake-target").addEventListener("change",()=>{
    if (model.clockMinutes($("wake-target").value)===null) { $("wake-target").value=wakeTarget; return; }
    wakeTarget=$("wake-target").value;
    try { localStorage.setItem("lifeLog.wakeTarget",wakeTarget); } catch { /* Preference still applies for this visit. */ }
    render();
  });
  await Promise.all([loadCatalog(),loadRecords()]);
  // Keep historical values visible even if the definition was physically removed.
  const known=new Set(["date",...fieldCatalog.map(field=>field.id)]);
  for (const row of dataset.daily) {
    for (const [id,value] of Object.entries(row)) {
      if (known.has(id) || value==="" || value==null) continue;
      fieldCatalog.push({id,label:id,type:"text",active:false});
      known.add(id);
    }
  }
  const repo=repository();
  if (window.LifeEntry) {
    window.LifeEntry.mount($("quick-entry"),{fields:fieldCatalog,repo,date:()=>$("entry-date").value});
  } else {
    const link=el("a",null,"打开 GitHub 记录表单");
    if (repo) link.href="https://github.com/"+repo+"/issues/new/choose";
    $("quick-entry").replaceChildren(link);
  }
  if (repo) {
    $("manage-fields").href="https://github.com/"+repo+"/edit/main/fields.json";
    $("field-guide").href="https://github.com/"+repo+"#管理记录项";
    $("manage-fields").hidden=$("field-guide").hidden=false;
  }
  if(loadErrors.length) {
    $("status").hidden=false;
    $("status").textContent=loadErrors.join("和")+"读取失败，相关统计暂缺。请刷新重试。";
  }
  renderTasks();
  render();
}

start().catch(()=>{
  $("status").hidden=false;
  $("status").textContent="暂时无法载入统计，可刷新重试，或直接下载 CSV。";
});
