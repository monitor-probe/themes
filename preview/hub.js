// A stand-in hub for theme previews, run in the visitor's browser: loaded first
// in the theme's own page, it answers the five reads a theme may make from
// generated data in the shapes the hub's public API returns, through fetch,
// XMLHttpRequest and WebSocket. Values follow the clock, so a theme polling or
// listening on the socket sees them move. When the hub's public API changes,
// this file changes with it.
//
// Nothing here reaches the network: the site is static files only, which
// Cloudflare Pages serves without counting requests, whereas a server-side
// stand-in is billed for every poll a theme makes (one theme measured 180 a
// minute). Wrapped in a function so no name leaks into the theme's scope.
//
// Every figure is a function of the node and the second, with nothing stored:
// all visitors see the same fleet at the same moment, and the cards, the charts
// and the traffic totals read the same functions, so they agree.

(() => {
  "use strict"

  const HISTORY_DAYS = 30
  const GiB = 1 << 30
  const DAY = 86400
  const TAU = 2 * Math.PI
  // The stand-in hub keeps its calendar in UTC+8, as most of its visitors do.
  const ZONE = 8 * 3600

  // ---- the fleet ----

  // os, kernel, arch, virt, cpu, cores, memory GiB, swap GiB, disk GiB
  const MACHINES = {
    epyc: ["Debian GNU/Linux 13 (trixie)", "6.12.57+deb13-amd64", "x86_64", "kvm", "AMD EPYC 9654 96-Core Processor", 4, 8, 2, 160],
    ubuntu: ["Ubuntu 24.04.3 LTS", "6.8.0-87-generic", "x86_64", "kvm", "AMD EPYC 7763 64-Core Processor", 2, 4, 0, 80],
    small: ["Debian GNU/Linux 12 (bookworm)", "6.1.0-40-amd64", "x86_64", "kvm", "Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz", 1, 1, 1, 20],
    tiny: ["Alpine Linux v3.22", "6.12.51-0-virt", "x86_64", "lxc", "AMD Ryzen 9 9950X 16-Core Processor", 1, 0.5, 0, 5],
    arm: ["Ubuntu 22.04.5 LTS", "6.8.0-1038-oracle", "aarch64", "kvm", "Neoverse-N1", 4, 24, 0, 200],
    rocky: ["Rocky Linux 9.6 (Blue Onyx)", "5.14.0-570.58.1.el9_6.x86_64", "x86_64", "vmware", "Intel(R) Xeon(R) Gold 6254 CPU @ 3.10GHz", 2, 2, 2, 50],
    arch: ["Arch Linux", "6.17.8-arch1-1", "x86_64", "kvm", "AMD EPYC-Milan Processor", 2, 2, 1, 40],
    centos: ["CentOS Linux 7 (Core)", "3.10.0-1160.el7.x86_64", "x86_64", "openvz", "Intel(R) Xeon(R) CPU E3-1270 v6 @ 3.80GHz", 2, 2, 0.25, 30],
    metal: ["Debian GNU/Linux 13 (trixie)", "6.12.57+deb13-amd64", "x86_64", "none", "AMD Ryzen 9 7950X3D 16-Core Processor", 32, 128, 8, 3500],
    nas: ["Debian GNU/Linux 12 (bookworm)", "6.1.0-40-amd64", "x86_64", "none", "Intel(R) N100", 4, 16, 4, 14800],
    router: ["OpenWrt 24.10.4", "6.6.110", "aarch64", "none", "Cortex-A53", 4, 1, 0, 7],
  }

  // allowance (0 is unlimited) and use over thirty days, both in the provider's
  // GB; bytes to that GB's kilo; which direction counts; the day it resets
  const PLANS = {
    tera: [1024, 430, 1024, "sum", 1],
    upload: [500, 410, 1000, "up", 12],
    heavy: [2000, 1900, 1000, "sum", 20],
    larger: [1024, 310, 1024, "max", 5],
    download: [200, 330, 1000, "down", 24],
    wide: [4096, 2600, 1024, "sum", 1],
    over: [1024, 1500, 1024, "sum", 15],
    lastday: [800, 420, 1000, "max", 31],
    free: [0, 5200, 1024, "sum", 1],
    idle: [0, 60, 1024, "sum", 1],
    port: [0, 21000, 1000, "sum", 1],
  }

  // A state is "ok", "fresh" for a node connected but not yet reporting, or for
  // one offline [a, b]: hours since its last report, between a and a + b.
  //
  // name, country, group, hours from UTC, machine, plan, latency from the three
  // probes or null where none is assigned, how far evenings slow it (0 to 1),
  // cycle, currency, price, expires (days from today or null), remark, state
  const SEED = [
    ["东京 · 软银", "JP", "亚洲", 9, "epyc", "tera", [58, 41, 76], 0.3, "monthly", "CNY", 29.9, 12, "", "ok"],
    ["香港 · CMI", "HK", "亚洲", 8, "ubuntu", "upload", [42, 45, 31], 0.2, "quarterly", "HKD", 120, 0, "今天到期", "ok"],
    ["新加坡", "SG", "亚洲", 8, "small", "larger", [78, 71, 64], 0.5, "yearly", "USD", 49.99, -3, "", [4, 6]],
    ["首尔", "KR", "亚洲", 9, "arm", "free", [67, 38, 82], 0.4, "60m", "KRW", 150000, 900, "", "ok"],
    ["洛杉矶 · CN2 GIA", "US", "美洲", -8, "epyc", "heavy", [134, 152, 168], 0.1, "yearly", "USD", 39.9, 397, "晚高峰三网直连", "ok"],
    ["圣何塞", "US", "美洲", -8, "metal", "port", [158, 163, 181], 0.6, "once", "USD", 120, null, "", "ok"],
    ["达拉斯 · 一个名字特别特别长的节点用来测试截断", "US", "美洲", -6, "rocky", "over", [189, 184, 207], 0.8, "monthly", "USD", 5, 40, "", "ok"],
    ["法兰克福", "DE", "欧洲", 1, "epyc", "wide", [203, 168, 196], 0.5, "biennial", "EUR", 79, 500, "", "ok"],
    ["阿姆斯特丹", "NL", "欧洲", 1, "ubuntu", "tera", [221, 187, 204], 0.5, "semiannual", "EUR", 18, 60, "", "fresh"],
    ["伦敦", "GB", "欧洲", 0, "small", "lastday", [214, 176, 219], 0.6, "triennial", "GBP", 99, 1000, "", "ok"],
    ["悉尼", "AU", "", 10, "arch", "download", [172, 139, 163], 0.4, "monthly", "AUD", 8.5, 20, "", "ok"],
    ["家里的 NAS", "CN", "", 8, "nas", "free", [6, 11, 14], 0, "once", "CNY", 0, null, "", "ok"],
    ["大阪", "JP", "亚洲", 9, "tiny", "download", [63, 49, 81], 0.7, "yearly", "JPY", 1980, 210, "", "ok"],
    ["香港 · BGP", "HK", "亚洲", 8, "small", "over", [36, 39, 34], 0.9, "monthly", "USD", 6.99, 5, "晚高峰会绕路", "ok"],
    ["吉隆坡", "MY", "亚洲", 8, "ubuntu", "larger", [89, 94, 72], 0.5, "monthly", "USD", 4.5, 17, "", [72, 96]],
    ["曼谷", "TH", "亚洲", 7, "rocky", "tera", [97, 88, 79], 0.5, "yearly", "THB", 1590, 88, "", "ok"],
    ["孟买", "IN", "亚洲", 5.5, "arm", "idle", [142, 131, 118], 0.6, "once", "USD", 0, null, "", "ok"],
    ["迪拜", "AE", "亚洲", 4, "arch", "upload", [168, 157, 149], 0.4, "quarterly", "USD", 21, 46, "", "ok"],
    ["西雅图", "US", "美洲", -8, "ubuntu", "wide", [149, 171, 174], 0.5, "yearly", "USD", 36, 152, "", "ok"],
    ["纽约", "US", "美洲", -5, "centos", "lastday", [224, 219, 238], 0.8, "yearly", "USD", 15, 3, "系统太旧，到期不续", "ok"],
    ["芝加哥", "US", "美洲", -6, "small", "tera", [198, 203, 216], 0.7, "yearly", "USD", 10.88, 301, "", "fresh"],
    ["多伦多", "CA", "美洲", -5, "epyc", "heavy", [211, 206, 229], 0.4, "monthly", "CAD", 12, 9, "", "ok"],
    ["圣保罗", "BR", "美洲", -3, "tiny", "larger", [312, 298, 327], 0.6, "monthly", "BRL", 25, 26, "", "ok"],
    ["巴黎", "FR", "欧洲", 1, "metal", "port", [196, 171, 201], 0.4, "monthly", "EUR", 45, 14, "", "ok"],
    ["赫尔辛基", "FI", "欧洲", 2, "arm", "free", [183, 164, 192], 0.3, "monthly", "EUR", 7.99, 23, "", "ok"],
    ["华沙", "PL", "欧洲", 1, "rocky", "over", [207, 178, 211], 0.6, "semiannual", "PLN", 96, 120, "", "ok"],
    ["苏黎世", "CH", "欧洲", 1, "small", "upload", [201, 174, 206], 0.5, "yearly", "CHF", 60, 260, "", [0.2, 1]],
    ["莫斯科", "RU", "欧洲", 3, "arch", "tera", [146, 119, 158], 0.7, "yearly", "RUB", 2400, 75, "", "ok"],
    ["约翰内斯堡", "ZA", "", 2, "ubuntu", "idle", [287, 274, 301], 0.5, "18m", "USD", 54, 333, "", "ok"],
    ["书房软路由", "", "", 8, "router", "free", null, 0, "once", "CNY", 0, null, "内网设备，没有分配探测", "ok"],
  ]

  // Uniform in [0, 1) from integers. The last mixing steps keep consecutive
  // seconds apart, which would otherwise land a constant distance from each other.
  function noise(a, b = 0, c = 0, d = 0) {
    let h = Math.imul(2166136261 ^ a, 16777619)
    h = Math.imul(h ^ b, 16777619) ^ (h >>> 13)
    h = Math.imul(h ^ c, 16777619) ^ (h >>> 13)
    h = Math.imul(h ^ d, 16777619) ^ (h >>> 13)
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
    return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32
  }

  const pages = (bytes) => Math.round(bytes / 4096) * 4096
  const hundredths = (x) => Math.round(x * 100) / 100

  // ---- activity ----

  // How busy a node is: 1 on average, peaking at nine in the evening local time,
  // with slow waves, irregular swings and the odd burst on top. Every part has a
  // closed integral, so the bytes moved between two moments are exact and the
  // day's traffic is the area under the day's chart. Swings and bursts are drawn
  // anew for each slot of time and cancel out over it, which keeps the integral
  // to the slot in progress.
  //
  // The shares below, the day's 0.38 and a burst's dip of at most 0.09 add up to
  // less than 1, so activity is never negative.
  const DAILY = 0.38
  const SLOW = [[17431, 0.07], [5077, 0.05]]
  const SWINGS = [[1500, 0.14], [420, 0.1], [130, 0.07], [11, 0.06]]
  const BURST = { slot: 2700, width: 0.04, height: 2.2 }

  // direction is 1 for receiving and 2 for sending, which share everything but
  // the swings of a few minutes and less.
  function line(id, zone, direction, rate) {
    const waves = [{ w: TAU / DAY, share: DAILY, phase: TAU * (zone / 24 - 21 / 24 + 0.25) }]
    for (const [i, [period, share]] of SLOW.entries()) {
      waves.push({ w: TAU / (period * (0.8 + 0.4 * noise(id, i, 20))), share, phase: TAU * noise(id, i, 21) })
    }
    const swings = SWINGS.map(([slot, share], i) => ({
      slot: slot * (0.8 + 0.4 * noise(id, i, 23)), share, key: 50 + 4 * i + (slot < 600 ? direction : 0),
    }))
    return { id, rate, waves, swings }
  }

  function burst(id, slot) {
    return {
      height: BURST.height * noise(id, slot, 70) ** 4,
      start: (1 - BURST.width) * noise(id, slot, 71),
    }
  }

  function activity({ id, waves, swings }, t) {
    let level = 1
    for (const { w, share, phase } of waves) level += share * Math.sin(w * t + phase)
    for (const { slot, share, key } of swings) {
      const n = Math.floor(t / slot), x = TAU * (t / slot - n)
      level += share * (0.6 * (2 * noise(id, n, key) - 1) * Math.sin(x) + 0.4 * (2 * noise(id, n, key, 1) - 1) * Math.sin(2 * x))
    }
    const n = Math.floor(t / BURST.slot), x = t / BURST.slot - n, { height, start } = burst(id, n)
    return level + height * ((x >= start && x < start + BURST.width ? 1 : 0) - BURST.width)
  }

  function integral({ id, waves, swings }, t) {
    let area = t
    for (const { w, share, phase } of waves) area -= (share / w) * Math.cos(w * t + phase)
    for (const { slot, share, key } of swings) {
      const n = Math.floor(t / slot), x = TAU * (t / slot - n)
      area += ((share * slot) / TAU) * (0.6 * (2 * noise(id, n, key) - 1) * (1 - Math.cos(x))
        + 0.2 * (2 * noise(id, n, key, 1) - 1) * (1 - Math.cos(2 * x)))
    }
    const n = Math.floor(t / BURST.slot), x = t / BURST.slot - n, { height, start } = burst(id, n)
    return area + BURST.slot * height * (Math.min(Math.max(x - start, 0), BURST.width) - BURST.width * x)
  }

  // Bytes over [from, to).
  const moved = (line, from, to) => (to > from ? Math.round(line.rate * (integral(line, to) - integral(line, from))) : 0)

  // The highest activity in [from, to): at four moments of it, and within each
  // burst it holds, plus what the swings of seconds add between them.
  function peak(line, from, to) {
    let top = 0
    for (let i = 0; i < 4; i++) top = Math.max(top, activity(line, from + ((to - from) * (i + 0.5)) / 4))
    for (let n = Math.floor(from / BURST.slot); n * BURST.slot < to; n++) {
      const middle = (n + burst(line.id, n).start + BURST.width / 2) * BURST.slot
      if (middle >= from && middle < to) top = Math.max(top, activity(line, middle))
    }
    return top + 0.03
  }

  const NODES = SEED.map((s, i) => {
    const id = i + 1
    const [name, country, group, zone, machine, plan, rtt, jam, cycle, currency, price, expires, remark, state] = s
    const [os, kernel, arch, virt, cpu_name, cpu_cores, mem, swap, disk] = MACHINES[machine]
    const [allowance, use, kilo, mode, resetDay] = PLANS[plan]
    // What a node sends for each byte it receives, then the bytes a second that
    // add up to the plan's use, give or take 30%, in the direction it counts.
    const sent = 0.2 + 0.9 * noise(id, 1)
    const counted = { sum: 1 + sent, up: sent, down: 1, max: Math.max(1, sent) }[mode]
    const rx = (use * (0.7 + 0.6 * noise(id, 22)) * kilo ** 3) / (30 * DAY * counted)
    return {
      id, name, country, group, rtt, jam, cycle, currency, price, expires, remark, state,
      os, kernel, arch, virt, cpu_name, cpu_cores, kilo, mode, resetDay,
      // The kernel and the filesystem keep a little of both for themselves.
      mem: pages(mem * GiB * 0.965), swap: pages(swap * GiB), disk: pages(disk * GiB * 0.98),
      allowance: allowance * kilo ** 3,
      rx: line(id, zone, 1, rx), tx: line(id, zone, 2, rx * sent),
      idle: 1 + 4 * noise(id, 2), busy: 8 + 50 * noise(id, 3) ** 2,
      created: Date.UTC(2026, 0, 1) / 1000 - Math.floor(300 * noise(id, 4)) * DAY,
      // Days between reboots: from five to about six hundred, mostly the former.
      reboots: Math.round(5 * 2 ** (7 * noise(id, 5)) * DAY),
      agent: machine === "centos" || noise(id, 6) < 0.15 ? "1.2.0" : "1.3.1",
    }
  })

  // ---- one node at one moment ----

  // The second a node last reported, or 0 for never. An offline one stays at the
  // same second for hours, so that its time offline counts up.
  function seen(n, now) {
    if (n.state === "fresh") return 0
    if (n.state === "ok") return now
    const [least, spread] = n.state.map((hours) => hours * 3600)
    return Math.floor((now - least) / spread) * spread
  }

  // CPU that scheduled jobs add over [from, to): some ten-minute slots hold one.
  function jobs(id, from, to) {
    let area = 0, top = 0
    for (let slot = Math.floor(from / 600); slot * 600 < to; slot++) {
      if (noise(id, slot, 30) >= 0.02) continue
      const start = slot * 600, end = start + 120 + 400 * noise(id, slot, 31)
      const overlap = Math.min(to, end) - Math.max(from, start)
      if (overlap <= 0) continue
      const height = 15 + 30 * noise(id, slot, 32)
      area += height * overlap
      top = Math.max(top, height)
    }
    return { mean: area / (to - from), top }
  }

  function cpu(n, t) {
    return Math.min(100, n.idle + (n.busy * activity(n.rx, t)) / 2 + jobs(n.id, t, t + 1).mean)
  }

  // A slow wander in [-1, 1], for what neither follows the traffic nor jumps.
  function drift(id, k, t) {
    const wave = (period, i) => Math.sin(TAU * (t / (period * (0.8 + 0.4 * noise(id, k, i))) + noise(id, k, i, 1)))
    return 0.55 * wave(40 * 3600, 1) + 0.35 * wave(7 * 3600, 2) + 0.1 * wave(3900, 3)
  }

  // What both the live metrics and the history rows carry beside CPU and traffic.
  function gauges(n, t) {
    const { id } = n
    const level = activity(n.rx, t)
    return {
      mem_used: pages(n.mem * (0.2 + 0.55 * noise(id, 7) + 0.06 * drift(id, 8, t) + 0.004 * noise(id, 9, t))),
      swap_used: pages(n.swap * (0.04 + 0.4 * noise(id, 10) ** 2 + 0.03 * drift(id, 11, t))),
      disk_used: pages(n.disk * (0.08 + 0.78 * noise(id, 12) + 0.01 * drift(id, 13, t / 8))),
      tcp: Math.round(6 + 180 * noise(id, 14) ** 2 * level + 4 * noise(id, 15, t)),
      udp: Math.round(3 + 10 * noise(id, 16) * level),
      procs: Math.round((n.virt === "lxc" || n.virt === "openvz" ? 18 : 80) + 60 * noise(id, 17) + 5 * drift(id, 18, t)),
    }
  }

  // ---- the calendar ----

  const date = (t) => new Date((t + ZONE) * 1000).toISOString().slice(0, 10)
  const midnight = (day) => Date.parse(day) / 1000 - ZONE

  // The latest reset on or before today. A month without the day resets on its last.
  function periodStart(now, resetDay) {
    const today = date(now)
    const [year, month] = today.split("-").map(Number)
    const reset = (m) => {
      const last = new Date(Date.UTC(year, m, 0)).getUTCDate()
      return new Date(Date.UTC(year, m - 1, Math.min(resetDay, last))).toISOString().slice(0, 10)
    }
    return today >= reset(month) ? reset(month) : reset(month - 1)
  }

  // ---- the node list ----

  function node(n, now) {
    const last = seen(n, now), online = n.state === "ok" || n.state === "fresh"
    const month_start = last ? periodStart(now, n.resetDay) : ""
    const since = (from) => ({ rx: last ? moved(n.rx, from, last) : 0, tx: last ? moved(n.tx, from, last) : 0 })
    const month = since(month_start && midnight(month_start)), day = since(midnight(date(now))), total = since(n.created)
    const used = { sum: month.rx + month.tx, up: month.tx, down: month.rx, max: Math.max(month.rx, month.tx) }[n.mode]
    // A load average trails the CPU by the minutes it averages over.
    const load = (minutes) => {
      let sum = 0
      for (let i = 0; i < 5; i++) sum += cpu(n, now - minutes * 12 * i)
      return hundredths((sum / 5 / 100) * n.cpu_cores * 1.1)
    }
    // Capacities arrive with the first report, so a node without one has none.
    const capacity = { mem_total: last && n.mem, swap_total: last && n.swap, disk_total: last && n.disk }
    const metrics = n.state === "ok" ? {
      cpu: hundredths(cpu(n, now)), load: [load(1), load(5), load(15)],
      ...capacity, ...gauges(n, now),
      net_rx: Math.round(n.rx.rate * activity(n.rx, now)), net_tx: Math.round(n.tx.rate * activity(n.tx, now)),
      uptime: (now + Math.floor(n.reboots * noise(n.id, 19))) % n.reboots,
      total_rx: total.rx, total_tx: total.tx, month_rx: month.rx, month_tx: month.tx,
    } : null
    return {
      id: n.id, name: n.name, sort: n.id, public: true, online, metrics,
      country: n.country, group: n.group, public_remark: n.remark,
      os: n.os, kernel: n.kernel, arch: n.arch, virt: n.virt, cpu_name: n.cpu_name, cpu_cores: n.cpu_cores,
      ...capacity, agent_version: n.agent,
      // As the hub answers: a node connected but never reported has no last
      // report, so 0 and null rather than a time.
      last_seen: last, last_seen_ago: last ? now - last : null,
      billing_cycle: n.cycle, currency: n.currency, price: n.price,
      expires_at: n.expires === null ? null : date(now + n.expires * DAY), expires_in: n.expires,
      // The allowance is in bytes, and traffic_base says how to write them: some
      // providers count a GB as 10⁹.
      traffic_limit: n.allowance, traffic_base: n.kilo, traffic_mode: n.mode, traffic_reset_day: n.resetDay, month_start,
      month_rx: month.rx, month_tx: month.tx, month_used: used,
      day_rx: day.rx, day_tx: day.tx, total_rx: total.rx, total_tx: total.tx,
    }
  }

  const snapshot = () => {
    const now = Math.floor(Date.now() / 1000)
    return { admin: false, nodes: NODES.map((n) => node(n, now)) }
  }

  // ---- history ----

  const PROBES = { 1: "电信", 2: "联通", 3: "移动" }

  // One probe's route on one day: evenings differ in how congested they are, some
  // days it runs longer, and on some it is cut for ten to forty minutes, given as
  // seconds into the day.
  function route(n, task, day) {
    const roll = (k) => noise(n.id, task, day, k)
    const cut = roll(40) < 0.08 ? DAY * 0.95 * roll(41) : Infinity
    const detour = n.jam && roll(42) < 0.08 ? 12 + 20 * roll(43) : 0
    return {
      day, base: n.rtt[task - 1] + detour, cut, restored: cut + 600 + 1800 * roll(44),
      jam: n.jam * (0.4 + 0.9 * noise(n.id, day, 38)), lossy: noise(n.id, task, 45),
    }
  }

  // How congested the routes into China are at a second of its day, peaking at
  // half past nine in the evening.
  const evening = (second) => Math.max(0, Math.cos(TAU * (second / DAY - 21.5 / 24))) ** 6

  // One probe's result at a minute: milliseconds, or null when lost.
  function probe(n, task, t, { day, base, cut, restored, jam, lossy }) {
    const second = t + ZONE - day * DAY
    if (second >= cut && second < restored) return null
    const slow = jam * evening(second)
    if (noise(n.id, task, t, 46) < 0.002 + 0.1 * slow * lossy) return null
    const jitter = (1 + base * 0.03) * (noise(n.id, task, t, 47) + 3 * noise(n.id, task, t, 48) ** 8)
    return Math.round(base + jitter + slow * (8 + base * 0.2) * (0.6 + 0.8 * noise(n.id, task, t, 49)))
  }

  // Same bucketing as the hub: steps of a minute up to a week, of an hour beyond.
  function history(n, url) {
    const q = url.searchParams
    const hours = Math.min(Math.max(Number(q.get("hours")) || 6, 1), HISTORY_DAYS * 24)
    const budget = Math.min(Math.max(Number(q.get("points")) || 1440, 60), 1440)
    const unit = hours > 7 * 24 ? 3600 : 60
    const step = unit * Math.max(1, Math.ceil((hours * 3600) / unit / budget))
    const now = Math.floor(Date.now() / 1000)
    const since = Math.floor((now - hours * 3600) / step) * step
    // Whole minutes up to the last report: none for a node that never reported,
    // and an offline one stops where it went offline.
    const until = Math.floor(seen(n, now) / 60) * 60
    const series = q.get("series")
    const metrics = [], ping = [], loss = {}
    if (series !== "ping") for (let ts = since; ts < until; ts += step) {
      const end = Math.min(ts + step, until), seconds = end - ts
      const rx = moved(n.rx, ts, end) / seconds, tx = moved(n.tx, ts, end) / seconds
      const load = n.idle + (n.busy * rx) / n.rx.rate / 2, job = jobs(n.id, ts, end)
      const mean = Math.min(100, load + job.mean), top = peak(n.rx, ts, end)
      metrics.push({
        ts, minutes: seconds / 60, cpu: hundredths(mean),
        cpu_max: hundredths(Math.min(100, Math.max(mean, n.idle + (n.busy * top) / 2 + job.top))),
        ...gauges(n, ts + Math.floor(seconds / 2)),
        net_rx: Math.round(rx), net_tx: Math.round(tx),
        net_rx_max: Math.round(Math.max(rx, n.rx.rate * top)), net_tx_max: Math.round(Math.max(tx, n.tx.rate * peak(n.tx, ts, end))),
      })
    }
    // Probe by probe, as the hub orders them. A point is the median of its
    // minutes' answers, with the band they spread over and the percentage lost
    // only where there is one; the window's loss likewise.
    if (series !== "metrics" && n.rtt) for (const task_id of [1, 2, 3]) {
      let lost = 0, sent = 0, today = {}
      for (let ts = since; ts < until; ts += step) {
        const answers = [], end = Math.min(ts + step, until), count = (end - ts) / 60
        for (let t = ts; t < end; t += 60) {
          const day = Math.floor((t + ZONE) / DAY)
          if (day !== today.day) today = route(n, task_id, day)
          const ms = probe(n, task_id, t, today)
          if (ms !== null) answers.push(ms)
        }
        answers.sort((a, b) => a - b)
        const middle = answers.length / 2, missing = count - answers.length
        const row = {
          ts, task_id,
          latency: answers.length ? Math.floor((answers[Math.ceil(middle) - 1] + answers[Math.floor(middle)]) / 2) : null,
        }
        if (answers[0] < answers.at(-1)) row.band = [answers[0], answers.at(-1)]
        if (missing) row.loss = Math.ceil((100 * missing) / count)
        ping.push(row)
        lost += missing
        sent += count
      }
      if (lost) loss[task_id] = (100 * lost) / sent
    }
    return { metrics, ping, step, probes: series === "metrics" || !n.rtt ? {} : PROBES, loss }
  }

  // ---- routing ----

  const json = (body) => ({ status: 200, type: "application/json", body: JSON.stringify(body) })
  const text = (status, body) => ({ status, type: "text/plain; charset=utf-8", body })

  // The hub's answer to a request for `url`, or null for one that is not the
  // hub's to answer and goes out as usual.
  function answer(method, url) {
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return null
    const path = url.pathname
    if (method.toUpperCase() !== "GET") return text(403, "这是主题预览站，不能修改设置")
    if (path === "/api/me") {
      return json({ authed: false, github: false, history_days: HISTORY_DAYS, public_page: true, site: url.origin, site_name: "主题预览" })
    }
    if (path === "/api/nodes") return json(snapshot())
    if (path === "/api/ws") return text(426, "需要 WebSocket")
    const m = /^\/api\/nodes\/(\d+)\/metrics$/.exec(path)
    const target = m && NODES.find((n) => n.id === +m[1])
    if (target) return json(history(target, url))
    if (/^\/api\/themes\/[^/]+\/config$/.test(path)) return json({})
    return text(404, "主题预览站没有这个接口")
  }

  // Against the document's base, as the browser resolves a relative address.
  const resolve = (url) => new URL(url, document.baseURI)

  // Read off the arguments rather than through `new Request`, which would take
  // the body of a Request passed in and leave nothing for the native fetch.
  const nativeFetch = window.fetch
  window.fetch = function fetch(input, init) {
    let a = null
    try {
      const request = input instanceof Request ? input : null
      a = answer(init?.method ?? request?.method ?? "GET", resolve(request ? request.url : String(input)))
    } catch {}
    if (!a) return nativeFetch.call(this, input, init)
    return Promise.resolve(new Response(a.body, { status: a.status, headers: { "content-type": a.type } }))
  }

  // The answer is served from a blob URL, so every part of the native object
  // works as usual. A blob always answers 200: refusals and unknown paths keep
  // their text but not their status, which only writes and mistakes ever see.
  // `open` resolves the blob URL, so it is revoked at once.
  const NativeXHR = window.XMLHttpRequest
  window.XMLHttpRequest = class XMLHttpRequest extends NativeXHR {
    open(method, url, ...rest) {
      const a = answer(method, resolve(url))
      if (!a) return super.open(method, url, ...rest)
      const blob = URL.createObjectURL(new Blob([a.body], { type: a.type }))
      super.open("GET", blob, ...rest)
      URL.revokeObjectURL(blob)
    }
  }

  // ---- the socket ----

  // Pushes every two seconds like the hub's, the first at once. With `gzip`, as
  // the hub answers `?gzip`: the same JSON gzipped, in a binary message. The
  // browser sends nothing but its close, so whatever `send` is given is dropped.
  class PreviewSocket extends EventTarget {
    constructor(url, gzip) {
      super()
      Object.assign(this, {
        url: url.href.replace(/^http/, "ws"), readyState: 0, binaryType: "blob", protocol: "", extensions: "", bufferedAmount: 0,
        onopen: null, onmessage: null, onerror: null, onclose: null,
      })
      this._gzip = gzip
      setTimeout(() => {
        if (this.readyState !== 0) return
        this.readyState = 1
        this._emit(new Event("open"))
        this._push()
        this._timer = setInterval(() => this._push(), 2000)
      })
    }
    _emit(event) {
      this.dispatchEvent(event)
      this[`on${event.type}`]?.call(this, event)
    }
    async _push() {
      let data = JSON.stringify(snapshot())
      if (this._gzip) {
        const packed = new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("gzip")))
        data = this.binaryType === "arraybuffer" ? await packed.arrayBuffer() : await packed.blob()
      }
      if (this.readyState === 1) this._emit(new MessageEvent("message", { data, origin: new URL(this.url).origin }))
    }
    send() {
      if (this.readyState === 0) throw new DOMException("Still in CONNECTING state.", "InvalidStateError")
    }
    close(code = 1000, reason = "") {
      if (this.readyState >= 2) return
      this.readyState = 2
      clearInterval(this._timer)
      setTimeout(() => {
        this.readyState = 3
        this._emit(new CloseEvent("close", { code, reason, wasClean: true }))
      })
    }
  }
  for (const [i, name] of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"].entries()) PreviewSocket.prototype[name] = i

  // A Proxy rather than a subclass, so a socket elsewhere is the native one and
  // `WebSocket.OPEN` and the like still read from the native class. A stand-in
  // passes `instanceof WebSocket` as well.
  window.WebSocket = new Proxy(window.WebSocket, {
    get(Native, key) {
      if (key === Symbol.hasInstance) return (v) => v instanceof PreviewSocket || v instanceof Native
      return Reflect.get(Native, key)
    },
    construct(Native, args, newTarget) {
      const url = resolve(args[0])
      const hub = url.host === location.host && url.pathname === "/api/ws"
      return hub ? new PreviewSocket(url, url.searchParams.has("gzip")) : Reflect.construct(Native, args, newTarget)
    },
  })

  // Themes link to the hub's sign-in page, which a preview does not have: the
  // static host answers /admin with the theme's own page, stopped here before
  // the theme starts.
  if (/^\/admin(\/|$)/.test(location.pathname)) {
    window.stop()
    document.documentElement.innerHTML = "<head><meta charset=utf-8><meta name=viewport content='width=device-width'></head>"
      + "<body style='font:15px/1.6 system-ui,sans-serif;padding:16px'>这是主题预览站，没有后台。把主题装到你自己的 hub 上，再在那里登录。</body>"
  }
})()
