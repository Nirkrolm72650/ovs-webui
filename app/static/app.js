let currentState = {
    bridges: [],
    available_interfaces: [],
    ip_forward: false,
    audit_log: []
};

document.addEventListener('DOMContentLoaded', () => {
    fetchState();
    setInterval(fetchState, 10000);
});

function toggleTheme() {
    const html = document.documentElement;
    const btn = document.getElementById('theme-btn');
    if (html.classList.contains('dark')) {
        html.classList.remove('dark');
        btn.textContent = 'Thème Sombre';
    } else {
        html.classList.add('dark');
        btn.textContent = 'Thème Clair';
    }
}

function switchTab(tabName) {
    ['bridges', 'topology', 'host-ifaces', 'flows'].forEach(t => {
        const view = document.getElementById(`view-${t}`);
        const btn = document.getElementById(`tab-btn-${t}`);
        if (t === tabName) {
            view.classList.remove('hidden');
            btn.className = 'pb-2.5 border-b-2 border-blue-600 font-medium text-blue-600 dark:text-blue-400 whitespace-nowrap';
        } else {
            view.classList.add('hidden');
            btn.className = 'pb-2.5 border-b-2 border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 whitespace-nowrap';
        }
    });
    if (tabName === 'flows') {
        fetchBridgeFlows();
    }
}

function showToast(message, isError = false) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = `fixed bottom-44 right-6 z-50 max-w-md px-4 py-3 rounded border text-xs font-medium shadow-lg ${
        isError
            ? 'bg-red-950 border-red-800 text-red-200'
            : 'bg-emerald-950 border-emerald-800 text-emerald-200'
    }`;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 4000);
}

async function fetchState() {
    try {
        const res = await fetch('/api/state');
        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.detail || 'Erreur serveur');
        }
        currentState = await res.json();
        document.getElementById('ovs-socket-status').textContent = 'Connecté';
        document.getElementById('ovs-socket-status').className = 'text-emerald-600 dark:text-emerald-400 font-medium';
        renderAll();
    } catch (e) {
        document.getElementById('ovs-socket-status').textContent = 'Erreur Socket OVS';
        document.getElementById('ovs-socket-status').className = 'text-red-500 font-medium';
        showToast(e.message, true);
    }
}

function renderAll() {
    updateStats();
    renderIpForward();
    renderBridges();
    renderTopology();
    renderHostInterfaces();
    renderAuditLog();
    updateDatalistAndSelects();
    refreshOpenIpModalIfNeeded();
}

function updateStats() {
    document.getElementById('stat-bridges').textContent = currentState.bridges.length;
    const totalPorts = currentState.bridges.reduce((acc, b) => acc + b.ports.length, 0);
    document.getElementById('stat-ports').textContent = totalPorts;
    document.getElementById('stat-avail').textContent = currentState.available_interfaces.length;

    const ipFwdStat = document.getElementById('stat-ipforward');
    ipFwdStat.textContent = currentState.ip_forward ? 'ON' : 'OFF';
    ipFwdStat.className = `text-2xl font-semibold mt-1 font-mono ${
        currentState.ip_forward ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-500'
    }`;
}

function renderIpForward() {
    const btn = document.getElementById('ip-forward-btn');
    if (currentState.ip_forward) {
        btn.textContent = 'ip_forward: ON';
        btn.className = 'px-2.5 py-1.5 text-xs font-mono font-medium rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 transition';
    } else {
        btn.textContent = 'ip_forward: OFF';
        btn.className = 'px-2.5 py-1.5 text-xs font-mono font-medium rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition';
    }
}

async function toggleIpForward() {
    const targetState = !currentState.ip_forward;
    try {
        await apiRequest('/api/system/ip-forward', 'POST', { enabled: targetState });
        showToast(`Routage IPv4 (ip_forward) ${targetState ? 'activé' : 'désactivé'}.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

function statusBadge(state) {
    const isUp = state === 'UP';
    return `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono font-medium ${
        isUp
            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
            : 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border border-zinc-500/20'
    }">
        <span class="w-1.5 h-1.5 rounded-full ${isUp ? 'bg-emerald-500' : 'bg-zinc-400'}"></span>
        ${state}
    </span>`;
}

function vlanBadge(port) {
    if (port.vlan_mode === 'access' && port.tag !== null) {
        if (port.tag === 999) {
            return `<span class="px-2 py-0.5 rounded text-[11px] font-mono bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20">
                Blackhole: VLAN 999
            </span>`;
        }
        return `<span class="px-2 py-0.5 rounded text-[11px] font-mono bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
            Access: VLAN ${port.tag}
        </span>`;
    }
    const trunksText = port.trunks && port.trunks.length > 0 ? port.trunks.join(', ') : 'All';
    return `<span class="px-2 py-0.5 rounded text-[11px] font-mono bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-500/20">
        Trunk: ${trunksText}
    </span>`;
}

function ipBadges(addresses = []) {
    const filtered = addresses.filter(a => a.scope === 'global' || a.family === 'inet');
    if (!filtered.length) {
        return '<span class="text-zinc-400 font-mono text-[11px]">—</span>';
    }
    return `<div class="flex flex-wrap gap-1">${filtered.map(a => `
        <span class="px-1.5 py-0.5 rounded text-[11px] font-mono bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/20">
            ${a.cidr}
        </span>
    `).join('')}</div>`;
}

function findInterfaceByName(name) {
    for (const br of currentState.bridges) {
        if (br.name === name) return br;
        for (const p of br.ports) {
            const iface = p.interfaces.find(i => i.name === name);
            if (iface) return iface;
        }
    }
    return currentState.available_interfaces.find(i => i.name === name) || null;
}

function renderBridges() {
    const container = document.getElementById('bridges-container');
    if (currentState.bridges.length === 0) {
        container.innerHTML = `
            <div class="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-md p-8 text-center">
                <p class="text-sm text-zinc-500">Aucun bridge Open vSwitch configuré sur cet hôte.</p>
                <button onclick="openModal('modal-new-bridge')" class="mt-3 px-3 py-1.5 text-xs font-medium rounded bg-blue-600 text-white">Créer le premier bridge</button>
            </div>`;
        return;
    }

    container.innerHTML = currentState.bridges.map(br => `
        <div class="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-md overflow-hidden shadow-sm">
            <div class="px-4 py-3 bg-zinc-50 dark:bg-zinc-800/40 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-4">
                <div class="flex items-center gap-3 flex-wrap">
                    <span class="font-mono font-bold text-sm text-zinc-900 dark:text-white">${br.name}</span>
                    ${statusBadge(br.state)}
                    <span class="text-xs font-mono text-zinc-500">${br.mac}</span>
                    ${ipBadges(br.addresses)}
                    <span class="text-[11px] px-2 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                        fail-mode: ${br.fail_mode}
                    </span>
                    ${br.stp_enable ? '<span class="text-[11px] px-2 py-0.5 rounded bg-purple-500/10 text-purple-400 border border-purple-500/20">STP</span>' : ''}
                    ${br.rstp_enable ? '<span class="text-[11px] px-2 py-0.5 rounded bg-purple-500/10 text-purple-400 border border-purple-500/20">RSTP</span>' : ''}
                </div>

                <div class="flex items-center gap-2 flex-wrap">
                    <button onclick="openIpModal('${br.name}')" class="px-2.5 py-1 text-xs rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                        IP / SVI
                    </button>
                    <button onclick="openAddPortModal('${br.name}')" class="px-2.5 py-1 text-xs font-medium rounded bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition">
                        + Ajouter Port
                    </button>
                    <button onclick='openEditBridgeModal(${JSON.stringify(br)})' class="px-2.5 py-1 text-xs rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                        Propriétés
                    </button>
                    <button onclick="deleteBridge('${br.name}')" class="px-2.5 py-1 text-xs rounded border border-red-300 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-500/10">
                        Supprimer
                    </button>
                </div>
            </div>

            <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                    <thead class="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 bg-zinc-50/50 dark:bg-zinc-900">
                        <tr>
                            <th class="py-2 px-4 font-medium">Port / Interface</th>
                            <th class="py-2 px-4 font-medium">Type</th>
                            <th class="py-2 px-4 font-medium">État</th>
                            <th class="py-2 px-4 font-medium">Adresses IP (L3)</th>
                            <th class="py-2 px-4 font-medium">VLAN</th>
                            <th class="py-2 px-4 font-medium text-right">Actions</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-zinc-200 dark:divide-zinc-800">
                        ${br.ports.map(port => {
                            const iface = port.interfaces[0] || {};
                            const isPatch = iface.type === 'patch';
                            const isInternal = iface.type === 'internal';
                            return `
                            <tr class="hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition">
                                <td class="py-2.5 px-4 font-mono font-medium">
                                    ${port.name}
                                    ${isInternal && !port.is_bridge_port ? '<span class="ml-1.5 text-[10px] text-cyan-500">(SVI / internal)</span>' : ''}
                                    ${isPatch && iface.peer ? `<span class="ml-1.5 text-[10px] text-indigo-400">↔ peer: ${iface.peer}</span>` : ''}
                                </td>
                                <td class="py-2.5 px-4 font-mono text-zinc-500">${iface.type || 'system'}</td>
                                <td class="py-2.5 px-4">${statusBadge(iface.state || 'DOWN')}</td>
                                <td class="py-2.5 px-4">${isPatch ? '<span class="text-zinc-500 text-[11px]">L2 Patch</span>' : ipBadges(iface.addresses)}</td>
                                <td class="py-2.5 px-4">${vlanBadge(port)}</td>
                                <td class="py-2.5 px-4 text-right space-x-1 whitespace-nowrap">
                                    ${!isPatch ? `
                                    <button onclick="openIpModal('${iface.name || port.name}')" class="px-2 py-1 rounded border border-cyan-500/30 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/10">
                                        IP
                                    </button>
                                    <button onclick="toggleIfaceState('${iface.name || port.name}', '${iface.state === 'UP' ? 'down' : 'up'}')" class="px-2 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                                        ${iface.state === 'UP' ? 'Down' : 'Up'}
                                    </button>` : ''}
                                    <button onclick='openEditPortModal(${JSON.stringify(port)})' class="px-2 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                                        VLAN
                                    </button>
                                    ${!port.is_bridge_port ? `
                                    <button onclick="setBlackholeVlan('${port.name}')" title="Isoler sur le VLAN 999 (Blackhole)" class="px-2 py-1 rounded border border-zinc-300 dark:border-zinc-700 text-zinc-500 hover:text-amber-400 hover:border-amber-500/40">
                                        999
                                    </button>
                                    <button onclick="deletePort('${br.name}', '${port.name}')" class="px-2 py-1 rounded border border-red-300 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-500/10">
                                        Détacher
                                    </button>` : ''}
                                </td>
                            </tr>`;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `).join('');
}

function renderTopology() {
    const container = document.getElementById('topology-container');
    if (currentState.bridges.length === 0) {
        container.innerHTML = '<p class="text-xs text-zinc-500">Aucun bridge à afficher.</p>';
        return;
    }

    container.innerHTML = currentState.bridges.map(br => `
        <div class="border border-zinc-200 dark:border-zinc-800 rounded p-4 bg-zinc-50/50 dark:bg-zinc-950/50">
            <div class="flex items-center gap-3 mb-3 flex-wrap">
                <span class="px-2.5 py-1 rounded bg-blue-600 text-white font-mono text-xs font-bold">BRIDGE: ${br.name}</span>
                ${statusBadge(br.state)}
                ${ipBadges(br.addresses)}
                <span class="text-xs text-zinc-500 font-mono">(${br.fail_mode})</span>
            </div>
            <div class="pl-6 border-l-2 border-zinc-300 dark:border-zinc-700 space-y-2.5 ml-3">
                ${br.ports.map(p => {
                    const iface = p.interfaces[0] || {};
                    return `
                    <div class="flex flex-wrap items-center gap-2 text-xs">
                        <span class="text-zinc-400 font-mono">└─</span>
                        <div class="flex flex-wrap items-center gap-2 px-3 py-1.5 rounded bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                            <span class="font-mono font-semibold">${p.name}</span>
                            ${statusBadge(iface.state || 'DOWN')}
                            ${vlanBadge(p)}
                            ${ipBadges(iface.addresses)}
                            ${iface.peer ? `<span class="text-indigo-400 font-mono text-[11px]">↔ ${iface.peer}</span>` : ''}
                            <span class="text-zinc-400 font-mono text-[11px]">[${iface.type || 'sys'}]</span>
                        </div>
                    </div>`;
                }).join('')}
            </div>
        </div>
    `).join('');
}

function renderHostInterfaces() {
    const tbody = document.getElementById('host-ifaces-tbody');
    if (currentState.available_interfaces.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="py-4 px-4 text-center text-zinc-500">Aucune interface disponible détectée.</td></tr>';
        return;
    }
    tbody.innerHTML = currentState.available_interfaces.map(iface => `
        <tr class="hover:bg-zinc-50 dark:hover:bg-zinc-800/30">
            <td class="py-2.5 px-4 font-mono font-medium">${iface.name}</td>
            <td class="py-2.5 px-4 font-mono text-zinc-500">${iface.kind}</td>
            <td class="py-2.5 px-4">${statusBadge(iface.operstate)}</td>
            <td class="py-2.5 px-4">${ipBadges(iface.addresses)}</td>
            <td class="py-2.5 px-4 font-mono text-zinc-500">${iface.mac}</td>
            <td class="py-2.5 px-4 text-right space-x-1.5">
                <button onclick="openIpModal('${iface.name}')" class="px-2 py-1 rounded border border-cyan-500/30 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/10">
                    IP
                </button>
                <button onclick="toggleIfaceState('${iface.name}', '${iface.operstate === 'UP' ? 'down' : 'up'}')" class="px-2 py-1 rounded border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800">
                    ${iface.operstate === 'UP' ? 'DOWN' : 'UP'}
                </button>
                ${iface.kind === 'veth' ? `
                <button onclick="deleteVirtualInterface('${iface.name}')" class="px-2 py-1 rounded border border-red-300 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-500/10">
                    Suppr. veth
                </button>` : ''}
            </td>
        </tr>
    `).join('');
}

function renderAuditLog() {
    const consoleEl = document.getElementById('audit-console');
    if (currentState.audit_log.length === 0) return;

    consoleEl.innerHTML = currentState.audit_log.map(entry => `
        <div class="flex items-start gap-2">
            <span class="text-zinc-500 shrink-0">[${entry.timestamp}]</span>
            <span class="${entry.success ? 'text-emerald-400' : 'text-red-400'} shrink-0">${entry.success ? '$' : '!'}</span>
            <span class="text-zinc-200 break-all">${entry.command}</span>
            ${entry.output ? `<span class="text-zinc-500 italic">→ ${entry.output}</span>` : ''}
        </div>
    `).join('');
}

function updateDatalistAndSelects() {
    const dl = document.getElementById('avail-ifaces-datalist');
    dl.innerHTML = currentState.available_interfaces.map(i => `<option value="${i.name}">${i.kind} (${i.operstate})</option>`).join('');

    const flowSel = document.getElementById('flow-bridge-select');
    const prevVal = flowSel.value;
    flowSel.innerHTML = currentState.bridges.map(b => `<option value="${b.name}">${b.name}</option>`).join('');
    if (prevVal && currentState.bridges.some(b => b.name === prevVal)) {
        flowSel.value = prevVal;
    }
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

function toggleVlanInputs(prefix) {
    const mode = document.getElementById(`${prefix}-vlan-mode`).value;
    document.getElementById(`${prefix}-access-group`).classList.toggle('hidden', mode !== 'access');
    document.getElementById(`${prefix}-trunk-group`).classList.toggle('hidden', mode !== 'trunk');
}

async function apiRequest(url, method, body = null) {
    const options = { method, headers: { 'Content-Type': 'application/json' } };
    if (body) options.body = JSON.stringify(body);
    const res = await fetch(url, options);
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Erreur lors de la requête');
    return data;
}

// --- Gestion IP / SVI ---

function openIpModal(ifaceName) {
    document.getElementById('ipm-iface').value = ifaceName;
    document.getElementById('ipm-title').textContent = ifaceName;
    renderIpModalList(ifaceName);
    openModal('modal-manage-ip');
}

function refreshOpenIpModalIfNeeded() {
    const modal = document.getElementById('modal-manage-ip');
    if (!modal.classList.contains('hidden')) {
        const ifaceName = document.getElementById('ipm-iface').value;
        if (ifaceName) renderIpModalList(ifaceName);
    }
}

function renderIpModalList(ifaceName) {
    const listEl = document.getElementById('ipm-list');
    const ifaceObj = findInterfaceByName(ifaceName);
    const addrs = (ifaceObj && ifaceObj.addresses) ? ifaceObj.addresses : [];

    if (!addrs.length) {
        listEl.innerHTML = '<div class="text-xs text-zinc-500 py-2">Aucune adresse IP configurée sur cette interface.</div>';
        return;
    }

    listEl.innerHTML = addrs.map(a => `
        <div class="flex items-center justify-between px-3 py-1.5 rounded bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono text-xs">
            <span>${a.cidr} <span class="text-[10px] text-zinc-400">(${a.scope})</span></span>
            <button onclick="removeIp('${ifaceName}', '${a.cidr}')" class="text-red-500 hover:underline text-[11px] font-sans">
                Supprimer
            </button>
        </div>
    `).join('');
}

async function submitAddIp(e) {
    e.preventDefault();
    const ifaceName = document.getElementById('ipm-iface').value;
    const cidr = document.getElementById('ipm-cidr').value.trim();
    try {
        await apiRequest(`/api/interfaces/${ifaceName}/ip`, 'POST', { cidr });
        document.getElementById('ipm-cidr').value = '';
        showToast(`Adresse ${cidr} ajoutée sur ${ifaceName}.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

async function removeIp(ifaceName, cidr) {
    try {
        await apiRequest(`/api/interfaces/${ifaceName}/ip?cidr=${encodeURIComponent(cidr)}`, 'DELETE');
        showToast(`Adresse ${cidr} supprimée de ${ifaceName}.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

// --- Liens Patch & Paires veth ---

function openPatchModal() {
    if (currentState.bridges.length < 2) {
        showToast('Créez au moins 2 bridges avant de les relier par un port patch.', true);
        return;
    }
    const opts = currentState.bridges.map(b => `<option value="${b.name}">${b.name}</option>`).join('');
    document.getElementById('pl-br-a').innerHTML = opts;
    document.getElementById('pl-br-b').innerHTML = opts;
    if (currentState.bridges[1]) {
        document.getElementById('pl-br-b').value = currentState.bridges[1].name;
    }
    openModal('modal-patch-link');
}

async function submitPatchLink(e) {
    e.preventDefault();
    const trunksRaw = document.getElementById('pl-trunks').value.trim();
    const trunks = trunksRaw ? trunksRaw.split(',').map(x => parseInt(x.trim(), 10)).filter(n => !isNaN(n)) : null;

    try {
        await apiRequest('/api/patch-links', 'POST', {
            bridge_a: document.getElementById('pl-br-a').value,
            port_a: document.getElementById('pl-port-a').value.trim(),
            bridge_b: document.getElementById('pl-br-b').value,
            port_b: document.getElementById('pl-port-b').value.trim(),
            trunks
        });
        closeModal('modal-patch-link');
        e.target.reset();
        showToast('Lien patch créé entre les deux bridges.');
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

function openVethModal() {
    const opts = '<option value="">-- Ne pas attacher maintenant --</option>' +
        currentState.bridges.map(b => `<option value="${b.name}">${b.name}</option>`).join('');
    document.getElementById('ve-bridge').innerHTML = opts;
    openModal('modal-veth');
}

async function submitVeth(e) {
    e.preventDefault();
    const br = document.getElementById('ve-bridge').value || null;
    const mode = document.getElementById('ve-mode').value;
    const tagVal = parseInt(document.getElementById('ve-tag').value, 10);

    try {
        await apiRequest('/api/veth', 'POST', {
            name_a: document.getElementById('ve-a').value.trim(),
            name_b: document.getElementById('ve-b').value.trim(),
            attach_bridge: br,
            vlan_mode: mode,
            tag: (mode === 'access' && !isNaN(tagVal)) ? tagVal : null
        });
        closeModal('modal-veth');
        e.target.reset();
        showToast('Paire veth créée.');
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

async function deleteVirtualInterface(ifaceName) {
    if (!confirm(`Supprimer l'interface virtuelle "${ifaceName}" ?`)) return;
    try {
        await apiRequest(`/api/interfaces/${ifaceName}`, 'DELETE');
        showToast(`Interface ${ifaceName} supprimée.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

// --- Bridges, Ports & Blackhole ---

async function submitNewBridge(e) {
    e.preventDefault();
    try {
        await apiRequest('/api/bridges', 'POST', {
            name: document.getElementById('nb-name').value.trim(),
            fail_mode: document.getElementById('nb-failmode').value,
            stp_enable: document.getElementById('nb-stp').checked,
            rstp_enable: document.getElementById('nb-rstp').checked
        });
        closeModal('modal-new-bridge');
        e.target.reset();
        showToast('Bridge créé avec succès.');
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

function openEditBridgeModal(br) {
    document.getElementById('eb-name').value = br.name;
    document.getElementById('eb-title').textContent = br.name;
    document.getElementById('eb-failmode').value = br.fail_mode;
    document.getElementById('eb-stp').checked = br.stp_enable;
    document.getElementById('eb-rstp').checked = br.rstp_enable;
    openModal('modal-edit-bridge');
}

async function submitEditBridge(e) {
    e.preventDefault();
    const name = document.getElementById('eb-name').value;
    try {
        await apiRequest(`/api/bridges/${name}`, 'PATCH', {
            fail_mode: document.getElementById('eb-failmode').value,
            stp_enable: document.getElementById('eb-stp').checked,
            rstp_enable: document.getElementById('eb-rstp').checked
        });
        closeModal('modal-edit-bridge');
        showToast(`Bridge ${name} mis à jour.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

async function deleteBridge(name) {
    if (!confirm(`Supprimer définitivement le bridge "${name}" et détacher tous ses ports ?`)) return;
    try {
        await apiRequest(`/api/bridges/${name}`, 'DELETE');
        showToast(`Bridge ${name} supprimé.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

function openAddPortModal(bridgeName) {
    document.getElementById('ap-bridge').value = bridgeName;
    document.getElementById('ap-bridge-title').textContent = bridgeName;
    document.getElementById('ap-vlan-mode').value = 'trunk';
    toggleVlanInputs('ap');
    openModal('modal-add-port');
}

async function submitAddPort(e) {
    e.preventDefault();
    const bridge = document.getElementById('ap-bridge').value;
    const mode = document.getElementById('ap-vlan-mode').value;
    const trunksRaw = document.getElementById('ap-trunks').value.trim();
    const trunks = trunksRaw ? trunksRaw.split(',').map(x => parseInt(x.trim(), 10)).filter(n => !isNaN(n)) : null;

    try {
        await apiRequest(`/api/bridges/${bridge}/ports`, 'POST', {
            port_name: document.getElementById('ap-name').value.trim(),
            internal: document.getElementById('ap-internal').checked,
            vlan_mode: mode,
            tag: mode === 'access' ? parseInt(document.getElementById('ap-tag').value, 10) : null,
            trunks: mode === 'trunk' ? trunks : null
        });
        closeModal('modal-add-port');
        e.target.reset();
        showToast('Port ajouté au bridge.');
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

function openEditPortModal(port) {
    document.getElementById('ep-name').value = port.name;
    document.getElementById('ep-title').textContent = port.name;
    document.getElementById('ep-vlan-mode').value = port.vlan_mode;
    document.getElementById('ep-tag').value = port.tag || '';
    document.getElementById('ep-trunks').value = (port.trunks || []).join(', ');
    toggleVlanInputs('ep');
    openModal('modal-edit-port');
}

async function submitEditPort(e) {
    e.preventDefault();
    const portName = document.getElementById('ep-name').value;
    const mode = document.getElementById('ep-vlan-mode').value;
    const trunksRaw = document.getElementById('ep-trunks').value.trim();
    const trunks = trunksRaw ? trunksRaw.split(',').map(x => parseInt(x.trim(), 10)).filter(n => !isNaN(n)) : null;

    try {
        await apiRequest(`/api/ports/${portName}`, 'PATCH', {
            vlan_mode: mode,
            tag: mode === 'access' ? parseInt(document.getElementById('ep-tag').value, 10) : null,
            trunks: mode === 'trunk' ? trunks : null
        });
        closeModal('modal-edit-port');
        showToast(`Configuration VLAN de ${portName} mise à jour.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

async function setBlackholeVlan(portName) {
    try {
        await apiRequest(`/api/ports/${portName}`, 'PATCH', {
            vlan_mode: 'access',
            tag: 999,
            trunks: null
        });
        showToast(`Port ${portName} isolé sur le VLAN 999 (Blackhole).`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

async function deletePort(bridgeName, portName) {
    if (!confirm(`Supprimer/détacher le port "${portName}" du bridge "${bridgeName}" ?`)) return;
    try {
        await apiRequest(`/api/bridges/${bridgeName}/ports/${portName}`, 'DELETE');
        showToast(`Port ${portName} détaché.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

async function toggleIfaceState(ifaceName, targetState) {
    try {
        await apiRequest(`/api/interfaces/${ifaceName}/state/${targetState}`, 'POST');
        showToast(`Interface ${ifaceName} passée à ${targetState.toUpperCase()}.`);
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

// --- OpenFlow ---

async function fetchBridgeFlows() {
    const br = document.getElementById('flow-bridge-select').value;
    const listEl = document.getElementById('flows-list');
    if (!br) {
        listEl.innerHTML = '<div class="text-zinc-500">Aucun bridge disponible.</div>';
        return;
    }
    try {
        const res = await fetch(`/api/bridges/${br}/flows`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Erreur OpenFlow');
        if (!data.flows.length) {
            listEl.innerHTML = '<div class="text-zinc-500">Aucune règle OpenFlow active.</div>';
            return;
        }
        listEl.innerHTML = data.flows.map(f => `<div class="border-b border-zinc-900 pb-1 break-all">${f}</div>`).join('');
    } catch (err) {
        listEl.innerHTML = `<div class="text-red-400">${err.message}</div>`;
    }
}

async function submitAddFlow(e) {
    e.preventDefault();
    const br = document.getElementById('flow-bridge-select').value;
    if (!br) return;
    try {
        await apiRequest(`/api/bridges/${br}/flows`, 'POST', {
            priority: parseInt(document.getElementById('fl-prio').value, 10),
            match: document.getElementById('fl-match').value.trim(),
            actions: document.getElementById('fl-actions').value.trim()
        });
        showToast(`Règle OpenFlow ajoutée sur ${br}.`);
        fetchBridgeFlows();
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}

async function resetBridgeFlows() {
    const br = document.getElementById('flow-bridge-select').value;
    if (!br || !confirm(`Réinitialiser les flux OpenFlow de ${br} vers le comportement switch L2 normal ?`)) return;
    try {
        await apiRequest(`/api/bridges/${br}/flows`, 'DELETE');
        showToast(`Table de flux de ${br} réinitialisée.`);
        fetchBridgeFlows();
        fetchState();
    } catch (err) {
        showToast(err.message, true);
    }
}