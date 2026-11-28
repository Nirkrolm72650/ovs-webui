import ipaddress
import json
import os
import re
import shlex
import subprocess
from collections import deque
from datetime import datetime
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

app = FastAPI(title="OVS Manager Complete", version="2.0.0")

OVS_DB_SOCK = os.getenv("OVS_DB_SOCK", "unix:/var/run/openvswitch/db.sock")
AUDIT_LOG = deque(maxlen=150)

IFACE_REGEX = re.compile(r"^[a-zA-Z0-9_.-]{1,15}$")


# --- Modèles Pydantic ---

class BridgeCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=15)
    fail_mode: Optional[str] = Field(default="standalone", pattern="^(standalone|secure)$")
    stp_enable: bool = False
    rstp_enable: bool = False

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        if not IFACE_REGEX.match(v):
            raise ValueError("Nom invalide (alphanumérique, _, ., - max 15 car.)")
        return v


class BridgeUpdate(BaseModel):
    fail_mode: Optional[str] = Field(default=None, pattern="^(standalone|secure)$")
    stp_enable: Optional[bool] = None
    rstp_enable: Optional[bool] = None


class PortCreate(BaseModel):
    port_name: str = Field(..., min_length=1, max_length=15)
    vlan_mode: str = Field(default="trunk", pattern="^(access|trunk)$")
    tag: Optional[int] = Field(default=None, ge=1, le=4094)
    trunks: Optional[List[int]] = Field(default=None)
    internal: bool = False

    @field_validator("port_name")
    @classmethod
    def validate_port_name(cls, v: str) -> str:
        if not IFACE_REGEX.match(v):
            raise ValueError("Nom de port invalide.")
        return v


class PortUpdate(BaseModel):
    vlan_mode: str = Field(..., pattern="^(access|trunk)$")
    tag: Optional[int] = Field(default=None, ge=1, le=4094)
    trunks: Optional[List[int]] = Field(default=None)


class PatchLinkCreate(BaseModel):
    bridge_a: str = Field(..., min_length=1, max_length=15)
    port_a: str = Field(..., min_length=1, max_length=15)
    bridge_b: str = Field(..., min_length=1, max_length=15)
    port_b: str = Field(..., min_length=1, max_length=15)
    trunks: Optional[List[int]] = Field(default=None)

    @field_validator("bridge_a", "port_a", "bridge_b", "port_b")
    @classmethod
    def validate_names(cls, v: str) -> str:
        if not IFACE_REGEX.match(v):
            raise ValueError("Nom d'interface ou de bridge invalide.")
        return v


class VethCreate(BaseModel):
    name_a: str = Field(..., min_length=1, max_length=15)
    name_b: str = Field(..., min_length=1, max_length=15)
    attach_bridge: Optional[str] = Field(default=None, max_length=15)
    vlan_mode: str = Field(default="access", pattern="^(access|trunk)$")
    tag: Optional[int] = Field(default=None, ge=1, le=4094)

    @field_validator("name_a", "name_b")
    @classmethod
    def validate_veth(cls, v: str) -> str:
        if not IFACE_REGEX.match(v):
            raise ValueError("Nom veth invalide.")
        return v


class IpAddressPayload(BaseModel):
    cidr: str = Field(..., min_length=3, max_length=45)

    @field_validator("cidr")
    @classmethod
    def validate_cidr(cls, v: str) -> str:
        try:
            iface = ipaddress.ip_interface(v.strip())
            return str(iface)
        except ValueError:
            raise ValueError("Format CIDR invalide (ex: 10.10.10.1/24).")


class IpForwardPayload(BaseModel):
    enabled: bool


class FlowCreate(BaseModel):
    priority: int = Field(default=100, ge=0, le=65535)
    match: str = Field(..., min_length=1, max_length=200)
    actions: str = Field(..., min_length=1, max_length=200)

    @field_validator("match", "actions")
    @classmethod
    def sanitize_flow(cls, v: str) -> str:
        # Autorise uniquement les caractères standards OpenFlow
        if not re.match(r"^[a-zA-Z0-9_=.,:/()-]+$", v.strip()):
            raise ValueError("Caractères non autorisés dans l'expression OpenFlow.")
        return v.strip()


# --- Fonctions Système & Audit ---

def log_command(cmd_list: List[str], success: bool, output: str = "", error: str = "", read_only: bool = False):
    if read_only:
        return
    AUDIT_LOG.appendleft({
        "timestamp": datetime.now().strftime("%H:%M:%S"),
        "command": " ".join(shlex.quote(arg) for arg in cmd_list),
        "success": success,
        "output": output.strip() or error.strip()
    })


def run_cmd(cmd: List[str], read_only: bool = False, source_label: str = "Système") -> str:
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=5)
        log_command(cmd, True, res.stdout, read_only=read_only)
        return res.stdout
    except subprocess.CalledProcessError as e:
        log_command(cmd, False, e.stdout, e.stderr, read_only=read_only)
        raise HTTPException(status_code=400, detail=f"Erreur {source_label} : {e.stderr.strip() or e.stdout.strip()}")
    except FileNotFoundError:
        raise HTTPException(status_code=500, detail=f"Commande introuvable : {cmd[0]}")


def run_ovs_vsctl(args: List[str], read_only: bool = False) -> str:
    cmd = ["ovs-vsctl", f"--db={OVS_DB_SOCK}"] + args
    return run_cmd(cmd, read_only=read_only, source_label="OVS")


def run_ovs_ofctl(args: List[str], read_only: bool = False) -> str:
    cmd = ["ovs-ofctl"] + args
    return run_cmd(cmd, read_only=read_only, source_label="OpenFlow")


def run_ip(args: List[str], read_only: bool = False) -> str:
    cmd = ["ip"] + args
    return run_cmd(cmd, read_only=read_only, source_label="iproute2")


def get_ip_forward_state() -> bool:
    try:
        with open("/proc/sys/net/ipv4/ip_forward", "r", encoding="utf-8") as f:
            return f.read().strip() == "1"
    except OSError:
        return False


def set_ip_forward_state(enabled: bool) -> bool:
    val = "1" if enabled else "0"
    run_cmd(["sysctl", "-w", f"net.ipv4.ip_forward={val}"], read_only=False, source_label="sysctl")
    return get_ip_forward_state()


def parse_ovs_table(table_name: str, columns: List[str]) -> dict:
    raw = run_ovs_vsctl(["-f", "json", "--columns=" + ",".join(columns), "list", table_name], read_only=True)
    data = json.loads(raw)
    headings = data.get("headings", [])
    rows = data.get("data", [])
    parsed = {}
    for row in rows:
        item = {}
        uuid = None
        for idx, col in enumerate(headings):
            val = row[idx]
            if isinstance(val, list) and len(val) == 2:
                if val[0] == "uuid":
                    val = val[1]
                elif val[0] == "set":
                    val = [x[1] if isinstance(x, list) and x[0] == "uuid" else x for x in val[1]]
                elif val[0] == "map":
                    val = {k: v for k, v in val[1]}
            if col == "_uuid":
                uuid = val
            item[col] = val
        if uuid:
            parsed[uuid] = item
    return parsed


def get_system_interfaces() -> dict:
    raw = run_ip(["-j", "-d", "addr", "show"], read_only=True)
    links = json.loads(raw)
    sys_ifaces = {}
    for link in links:
        name = link.get("ifname")
        linkinfo = link.get("linkinfo", {})
        addresses = []
        for addr_info in link.get("addr_info", []):
            local = addr_info.get("local")
            prefixlen = addr_info.get("prefixlen")
            family = addr_info.get("family")
            scope = addr_info.get("scope", "global")
            if local and prefixlen is not None:
                addresses.append({
                    "cidr": f"{local}/{prefixlen}",
                    "family": family,
                    "scope": scope
                })

        sys_ifaces[name] = {
            "name": name,
            "operstate": link.get("operstate", "UNKNOWN").upper(),
            "flags": link.get("flags", []),
            "mac": link.get("address", "00:00:00:00:00:00"),
            "mtu": link.get("mtu", 1500),
            "kind": linkinfo.get("info_kind", "physical"),
            "master": link.get("master", None),
            "addresses": addresses
        }
    return sys_ifaces


# --- Endpoints API ---

@app.get("/api/state")
def get_full_state():
    try:
        bridges_db = parse_ovs_table("Bridge", ["_uuid", "name", "ports", "fail_mode", "stp_enable", "rstp_enable", "datapath_type"])
        ports_db = parse_ovs_table("Port", ["_uuid", "name", "interfaces", "tag", "trunks", "vlan_mode"])
        ifaces_db = parse_ovs_table("Interface", ["_uuid", "name", "type", "options", "mac_in_use", "admin_state", "link_state", "ofport", "error"])
        sys_ifaces = get_system_interfaces()
        ip_forward = get_ip_forward_state()
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=503, detail=f"Impossible de communiquer avec OVS : {str(e)}")

    bridges_out = []
    attached_iface_names = set()

    for b_uuid, b in bridges_db.items():
        b_name = b["name"]
        sys_b = sys_ifaces.get(b_name, {})
        b_ports = []

        port_uuids = b.get("ports", [])
        if isinstance(port_uuids, str):
            port_uuids = [port_uuids]

        for p_uuid in port_uuids:
            p = ports_db.get(p_uuid)
            if not p:
                continue

            iface_uuids = p.get("interfaces", [])
            if isinstance(iface_uuids, str):
                iface_uuids = [iface_uuids]

            p_ifaces = []
            for i_uuid in iface_uuids:
                iface = ifaces_db.get(i_uuid)
                if not iface:
                    continue
                i_name = iface["name"]
                attached_iface_names.add(i_name)
                sys_i = sys_ifaces.get(i_name, {})

                iface_type = iface.get("type") or sys_i.get("kind", "system")
                options = iface.get("options") if isinstance(iface.get("options"), dict) else {}

                if iface_type == "patch":
                    link_state = "UP"
                else:
                    link_state = (iface.get("link_state") or sys_i.get("operstate") or "DOWN").upper()
                    if link_state not in ("UP", "DOWN"):
                        link_state = "UP" if "UP" in sys_i.get("flags", []) else "DOWN"

                p_ifaces.append({
                    "name": i_name,
                    "type": iface_type,
                    "peer": options.get("peer"),
                    "mac": iface.get("mac_in_use") or sys_i.get("mac", "N/A"),
                    "state": link_state,
                    "ofport": iface.get("ofport", -1),
                    "mtu": sys_i.get("mtu", 1500),
                    "addresses": sys_i.get("addresses", []),
                    "error": iface.get("error") if iface.get("error") != [] else None
                })

            tag = p.get("tag") if isinstance(p.get("tag"), int) else None
            trunks = p.get("trunks") if isinstance(p.get("trunks"), list) else []
            vlan_mode = p.get("vlan_mode")
            if not vlan_mode or isinstance(vlan_mode, list):
                vlan_mode = "access" if tag is not None else "trunk"

            b_ports.append({
                "uuid": p_uuid,
                "name": p["name"],
                "vlan_mode": vlan_mode,
                "tag": tag,
                "trunks": trunks,
                "is_bridge_port": p["name"] == b_name,
                "interfaces": p_ifaces
            })

        b_ports.sort(key=lambda x: (not x["is_bridge_port"], x["name"]))

        bridges_out.append({
            "uuid": b_uuid,
            "name": b_name,
            "state": "UP" if "UP" in sys_b.get("flags", []) else "DOWN",
            "mac": sys_b.get("mac", "N/A"),
            "addresses": sys_b.get("addresses", []),
            "fail_mode": b.get("fail_mode") if isinstance(b.get("fail_mode"), str) else "standalone",
            "stp_enable": bool(b.get("stp_enable", False)),
            "rstp_enable": bool(b.get("rstp_enable", False)),
            "ports": b_ports
        })

    available_ifaces = [
        info for name, info in sys_ifaces.items()
        if name not in attached_iface_names and name != "lo" and info["kind"] != "openvswitch"
    ]

    return {
        "bridges": sorted(bridges_out, key=lambda x: x["name"]),
        "available_interfaces": sorted(available_ifaces, key=lambda x: x["name"]),
        "ip_forward": ip_forward,
        "audit_log": list(AUDIT_LOG)
    }


# --- L3 / IP / ip_forward ---

@app.post("/api/system/ip-forward")
def toggle_ip_forward(payload: IpForwardPayload):
    state = set_ip_forward_state(payload.enabled)
    return {"status": "ok", "ip_forward": state}


@app.post("/api/interfaces/{iface_name}/ip")
def add_ip_address(iface_name: str, payload: IpAddressPayload):
    if not IFACE_REGEX.match(iface_name):
        raise HTTPException(status_code=400, detail="Nom d'interface invalide.")
    run_ip(["addr", "add", payload.cidr, "dev", iface_name])
    return {"status": "ok"}


@app.delete("/api/interfaces/{iface_name}/ip")
def remove_ip_address(iface_name: str, cidr: str):
    if not IFACE_REGEX.match(iface_name):
        raise HTTPException(status_code=400, detail="Nom d'interface invalide.")
    try:
        validated_cidr = str(ipaddress.ip_interface(cidr.strip()))
    except ValueError:
        raise HTTPException(status_code=400, detail="Format CIDR invalide.")
    run_ip(["addr", "del", validated_cidr, "dev", iface_name])
    return {"status": "ok"}


# --- Bridges ---

@app.post("/api/bridges")
def create_bridge(payload: BridgeCreate):
    cmd = ["add-br", payload.name]
    cmd += ["--", "set", "Bridge", payload.name, f"fail_mode={payload.fail_mode}"]
    cmd += [f"stp_enable={'true' if payload.stp_enable else 'false'}"]
    cmd += [f"rstp_enable={'true' if payload.rstp_enable else 'false'}"]
    run_ovs_vsctl(cmd)
    run_ip(["link", "set", "dev", payload.name, "up"])
    return {"status": "ok"}


@app.patch("/api/bridges/{bridge_name}")
def update_bridge(bridge_name: str, payload: BridgeUpdate):
    if not IFACE_REGEX.match(bridge_name):
        raise HTTPException(status_code=400, detail="Nom de bridge invalide.")
    sets = []
    if payload.fail_mode is not None:
        sets.append(f"fail_mode={payload.fail_mode}")
    if payload.stp_enable is not None:
        sets.append(f"stp_enable={'true' if payload.stp_enable else 'false'}")
    if payload.rstp_enable is not None:
        sets.append(f"rstp_enable={'true' if payload.rstp_enable else 'false'}")
    if sets:
        run_ovs_vsctl(["set", "Bridge", bridge_name] + sets)
    return {"status": "ok"}


@app.delete("/api/bridges/{bridge_name}")
def delete_bridge(bridge_name: str):
    if not IFACE_REGEX.match(bridge_name):
        raise HTTPException(status_code=400, detail="Nom de bridge invalide.")
    run_ovs_vsctl(["--if-exists", "del-br", bridge_name])
    return {"status": "ok"}


# --- Ports & Patch Links ---

@app.post("/api/bridges/{bridge_name}/ports")
def add_port(bridge_name: str, payload: PortCreate):
    if not IFACE_REGEX.match(bridge_name):
        raise HTTPException(status_code=400, detail="Nom de bridge invalide.")

    cmd = ["add-port", bridge_name, payload.port_name]

    if payload.vlan_mode == "access" and payload.tag is not None:
        cmd.append(f"tag={payload.tag}")
    elif payload.vlan_mode == "trunk" and payload.trunks:
        trunks_str = ",".join(str(t) for t in payload.trunks if 1 <= t <= 4094)
        if trunks_str:
            cmd.append(f"trunks={trunks_str}")

    if payload.internal:
        cmd += ["--", "set", "Interface", payload.port_name, "type=internal"]

    run_ovs_vsctl(cmd)
    try:
        run_ip(["link", "set", "dev", payload.port_name, "up"])
    except HTTPException:
        pass
    return {"status": "ok"}


@app.post("/api/patch-links")
def create_patch_link(payload: PatchLinkCreate):
    if payload.bridge_a == payload.bridge_b:
        raise HTTPException(status_code=400, detail="Les deux bridges doivent être différents.")
    if payload.port_a == payload.port_b:
        raise HTTPException(status_code=400, detail="Les noms des deux ports patch doivent être distincts.")

    trunks_arg = []
    if payload.trunks:
        trunks_str = ",".join(str(t) for t in payload.trunks if 1 <= t <= 4094)
        if trunks_str:
            trunks_arg = [f"trunks={trunks_str}"]

    cmd = [
        "add-port", payload.bridge_a, payload.port_a, *trunks_arg,
        "--", "set", "Interface", payload.port_a, "type=patch", f"options:peer={payload.port_b}",
        "--", "add-port", payload.bridge_b, payload.port_b, *trunks_arg,
        "--", "set", "Interface", payload.port_b, "type=patch", f"options:peer={payload.port_a}"
    ]
    run_ovs_vsctl(cmd)
    return {"status": "ok"}


@app.patch("/api/ports/{port_name}")
def update_port_vlan(port_name: str, payload: PortUpdate):
    if not IFACE_REGEX.match(port_name):
        raise HTTPException(status_code=400, detail="Nom de port invalide.")

    if payload.vlan_mode == "access":
        if payload.tag is None:
            raise HTTPException(status_code=400, detail="Un tag VLAN (1-4094) est requis en mode Access.")
        run_ovs_vsctl([
            "clear", "Port", port_name, "trunks",
            "--", "set", "Port", port_name, "vlan_mode=access", f"tag={payload.tag}"
        ])
    else:
        if payload.trunks:
            trunks_str = ",".join(str(t) for t in payload.trunks if 1 <= t <= 4094)
            cmd = ["clear", "Port", port_name, "tag", "--", "set", "Port", port_name, "vlan_mode=trunk", f"trunks={trunks_str}"]
        else:
            cmd = ["clear", "Port", port_name, "tag", "--", "clear", "Port", port_name, "trunks", "--", "set", "Port", port_name, "vlan_mode=trunk"]
        run_ovs_vsctl(cmd)

    return {"status": "ok"}


@app.delete("/api/bridges/{bridge_name}/ports/{port_name}")
def delete_port(bridge_name: str, port_name: str):
    if not IFACE_REGEX.match(bridge_name) or not IFACE_REGEX.match(port_name):
        raise HTTPException(status_code=400, detail="Nom invalide.")
    run_ovs_vsctl(["--if-exists", "del-port", bridge_name, port_name])
    return {"status": "ok"}


# --- Paires veth & Interfaces ---

@app.post("/api/veth")
def create_veth_pair(payload: VethCreate):
    if payload.name_a == payload.name_b:
        raise HTTPException(status_code=400, detail="Les deux extrémités veth doivent avoir des noms différents.")

    run_ip(["link", "add", payload.name_a, "type", "veth", "peer", "name", payload.name_b])
    run_ip(["link", "set", payload.name_a, "up"])
    run_ip(["link", "set", payload.name_b, "up"])

    if payload.attach_bridge:
        if not IFACE_REGEX.match(payload.attach_bridge):
            raise HTTPException(status_code=400, detail="Nom de bridge cible invalide.")
        cmd = ["add-port", payload.attach_bridge, payload.name_a]
        if payload.vlan_mode == "access" and payload.tag is not None:
            cmd.append(f"tag={payload.tag}")
        run_ovs_vsctl(cmd)

    return {"status": "ok"}


@app.delete("/api/interfaces/{iface_name}")
def delete_virtual_interface(iface_name: str):
    if not IFACE_REGEX.match(iface_name):
        raise HTTPException(status_code=400, detail="Nom d'interface invalide.")
    run_ip(["link", "delete", iface_name])
    return {"status": "ok"}


@app.post("/api/interfaces/{iface_name}/state/{state}")
def toggle_interface_state(iface_name: str, state: str):
    if not IFACE_REGEX.match(iface_name) or state not in ("up", "down"):
        raise HTTPException(status_code=400, detail="Paramètres invalides.")
    run_ip(["link", "set", "dev", iface_name, state])
    return {"status": "ok"}


# --- OpenFlow (ovs-ofctl) ---

@app.get("/api/bridges/{bridge_name}/flows")
def get_bridge_flows(bridge_name: str):
    if not IFACE_REGEX.match(bridge_name):
        raise HTTPException(status_code=400, detail="Nom de bridge invalide.")
    out = run_ovs_ofctl(["dump-flows", bridge_name], read_only=True)
    lines = [line.strip() for line in out.splitlines() if line.strip() and not line.startswith("NXST_FLOW")]
    return {"bridge": bridge_name, "flows": lines}


@app.post("/api/bridges/{bridge_name}/flows")
def add_bridge_flow(bridge_name: str, payload: FlowCreate):
    if not IFACE_REGEX.match(bridge_name):
        raise HTTPException(status_code=400, detail="Nom de bridge invalide.")
    rule = f"priority={payload.priority},{payload.match},actions={payload.actions}"
    run_ovs_ofctl(["add-flow", bridge_name, rule])
    return {"status": "ok"}


@app.delete("/api/bridges/{bridge_name}/flows")
def reset_bridge_flows(bridge_name: str):
    if not IFACE_REGEX.match(bridge_name):
        raise HTTPException(status_code=400, detail="Nom de bridge invalide.")
    run_ovs_ofctl(["del-flows", bridge_name])
    run_ovs_ofctl(["add-flow", bridge_name, "priority=0,actions=normal"])
    return {"status": "ok"}


app.mount("/static", StaticFiles(directory="app/static"), name="static")


@app.get("/")
def read_index():
    return FileResponse("app/static/index.html")