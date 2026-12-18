"""OI-MESH-001: Watertight anatomical 3D mesh generator in Standard RAS (+X Right, +Y Anterior, +Z Superior, mm)."""
from collections import deque
import json
from pathlib import Path
from typing import Any
import numpy as np

from ai_services.reconstruction.statistical_shape_model.ssm import KneeSSMParameters

MODEL_ID = "OI-MESH-001"
MODEL_VERSION = "2.1.0-ras-watertight"
COORDINATE_FRAME = "Standard-RAS-mm (+X Right, +Y Anterior, +Z Superior)"


def transform_yup_to_ras(verts: np.ndarray, normals: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    Explicit proper rigid rotation (det = +1) from Y-up knee generator coordinates
    (x_ml, y_sup, z_ant) into Standard RAS (+X Right, +Y Anterior, +Z Superior):
        X_ras = -x_ml
        Y_ras =  z_ant
        Z_ras =  y_sup
    Preserves triangle winding and strictly positive signed volume.
    """
    v_ras = np.column_stack([-verts[:, 0], verts[:, 2], verts[:, 1]]).astype(np.float32)
    n_ras = np.column_stack([-normals[:, 0], normals[:, 2], normals[:, 1]]).astype(np.float32)
    return v_ras, n_ras


def _count_connected_components(num_verts: int, faces: np.ndarray) -> int:
    if num_verts == 0 or len(faces) == 0:
        return 0
    adj: list[list[int]] = [[] for _ in range(num_verts)]
    for a, b, c in faces.tolist():
        adj[a].extend((b, c))
        adj[b].extend((a, c))
        adj[c].extend((a, b))
    visited = [False] * num_verts
    comps = 0
    for start in range(num_verts):
        if not visited[start] and adj[start]:
            comps += 1
            q = deque([start])
            visited[start] = True
            while q:
                u = q.popleft()
                for v in adj[u]:
                    if not visited[v]:
                        visited[v] = True
                        q.append(v)
    return comps


def verify_watertight_manifold(verts: np.ndarray, faces: np.ndarray) -> dict[str, Any]:
    """
    Verify topological watertightness and outward normal consistency separately from anatomical accuracy:
    - boundary_edges == 0
    - non_manifold_edges == 0
    - connected_components count
    - outward_normals_consistent via positive signed volume
    """
    undirected: dict[tuple[int, int], int] = {}
    directed_dups = 0
    seen_directed: set[tuple[int, int]] = set()
    signed_vol6 = 0.0

    for a, b, c in faces.tolist():
        for u, v in ((a, b), (b, c), (c, a)):
            if (u, v) in seen_directed:
                directed_dups += 1
            seen_directed.add((u, v))
            e = (u, v) if u < v else (v, u)
            undirected[e] = undirected.get(e, 0) + 1
        va, vb, vc = verts[a], verts[b], verts[c]
        signed_vol6 += float(np.dot(va, np.cross(vb, vc)))

    boundary_edges = sum(1 for cnt in undirected.values() if cnt == 1)
    non_manifold_edges = sum(1 for cnt in undirected.values() if cnt != 2)
    connected_components = _count_connected_components(len(verts), faces)
    signed_vol = round(signed_vol6 / 6.0, 2)
    normals_ok = directed_dups == 0 and signed_vol > 0
    watertight = boundary_edges == 0 and non_manifold_edges == 0 and normals_ok and len(faces) > 0
    return {
        "watertight": watertight,
        "boundary_edges": int(boundary_edges),
        "non_manifold_edges": int(non_manifold_edges),
        "connected_components": int(connected_components),
        "directed_duplicates": int(directed_dups),
        "outward_normals_consistent": bool(normals_ok),
        "signed_volume_mm3": signed_vol,
        "topology_status": "Valid closed manifold" if watertight else "Topology warning",
        "anatomical_accuracy_status": "Estimated geometry only — topology validity does not prove patient anatomical accuracy",
    }


def _build_grid_surface(vertices_grid: np.ndarray, close_top: bool = True, close_bottom: bool = True):
    """
    Convert an (n_rings, n_theta, 3) parametric surface grid (with y increasing along r and
    theta advancing counter-clockwise around +y in X-Z) into a strictly watertight manifold mesh
    with consistent outward normals.
    """
    n_rings, n_theta, _ = vertices_grid.shape
    verts = vertices_grid.reshape(-1, 3)
    faces = []

    for r in range(n_rings - 1):
        for t in range(n_theta):
            t_next = (t + 1) % n_theta
            i0 = r * n_theta + t
            i1 = r * n_theta + t_next
            i2 = (r + 1) * n_theta + t
            i3 = (r + 1) * n_theta + t_next
            faces.append([i0, i2, i1])
            faces.append([i1, i2, i3])

    verts_list = verts.tolist()

    # Consistent outward winding: side ring r=0 traverses (i1 -> i0), so bottom cap uses (c, t, t_next)
    if close_bottom:
        bot_center = verts[:n_theta].mean(axis=0).tolist()
        c_idx = len(verts_list)
        verts_list.append(bot_center)
        for t in range(n_theta):
            t_next = (t + 1) % n_theta
            faces.append([c_idx, t, t_next])

    # Top ring r=n_rings-1 traverses (i2 -> i3), so top cap uses (c, top+t_next, top+t)
    if close_top:
        top_start = (n_rings - 1) * n_theta
        top_center = verts[top_start : top_start + n_theta].mean(axis=0).tolist()
        c_idx = len(verts_list)
        verts_list.append(top_center)
        for t in range(n_theta):
            t_next = (t + 1) % n_theta
            faces.append([c_idx, top_start + t_next, top_start + t])

    v_arr = np.array(verts_list, dtype=np.float32)
    f_arr = np.array(faces, dtype=np.int32)

    # Ensure positive outward orientation globally via signed volume check
    v0 = v_arr[f_arr[:, 0]]
    v1 = v_arr[f_arr[:, 1]]
    v2 = v_arr[f_arr[:, 2]]
    signed_vol = float(np.sum(np.einsum("ij,ij->i", v0, np.cross(v1, v2)))) / 6.0
    if signed_vol < 0:
        f_arr = f_arr[:, [0, 2, 1]]
        v0 = v_arr[f_arr[:, 0]]
        v1 = v_arr[f_arr[:, 1]]
        v2 = v_arr[f_arr[:, 2]]

    normals = np.zeros_like(v_arr)
    fn = np.cross(v1 - v0, v2 - v0)
    for k in range(3):
        np.add.at(normals, f_arr[:, k], fn)
    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    normals = normals / np.maximum(norms, 1e-6)

    return v_arr, normals, f_arr


def generate_femur_mesh(params: KneeSSMParameters, side: str = "Left Knee") -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Generate watertight distal femur with medial/lateral condyles, intercondylar notch, trochlear groove, and capped shaft."""
    n_rings = 50
    n_theta = 64
    theta = np.linspace(0, 2 * np.pi, n_theta, endpoint=False)
    half_ml = params.femoral_ml_width_mm * 0.5
    half_ap = params.femoral_ap_depth_mm * 0.5

    lat_sign = 1.0 if "Left" in side else -1.0
    tilt_rad = np.radians(180.0 - params.knee_alignment_deg) * lat_sign * 0.65

    grid = np.zeros((n_rings, n_theta, 3), dtype=np.float32)
    y_vals = np.linspace(4.0, 124.0, n_rings)

    for r, y in enumerate(y_vals):
        t = (y - 4.0) / 120.0
        flare = np.exp(-((t / 0.28) ** 2))
        epicondyle_flare = np.exp(-(((t - 0.14) / 0.08) ** 2))

        rx = 16.0 + (half_ml - 16.0) * flare + 2.6 * epicondyle_flare
        rz = 15.2 + (half_ap - 15.2) * flare

        # Clear bilobed condyles + deep posterior intercondylar notch + anterior trochlear groove
        condyle_lobe = 1.0 + 0.21 * flare * np.cos(2.0 * theta)
        notch = 0.0
        trochlea = 0.0
        if t < 0.30:
            distal_w = (1.0 - t / 0.30) ** 1.15
            notch = 0.50 * distal_w * np.exp(-((np.cos(theta) / 0.25) ** 2)) * np.maximum(0.0, -np.sin(theta))
            trochlea = 0.24 * distal_w * np.exp(-((np.cos(theta) / 0.28) ** 2)) * np.maximum(0.0, np.sin(theta))

        r_x = rx * condyle_lobe * (1.0 - 0.12 * notch)
        r_z = rz * (1.0 - notch - trochlea)

        # Smooth distal condylar closure and subtle proximal shaft bevel so caps close smoothly
        cap_bottom = np.sin(np.clip(t / 0.085, 0.20, 1.0) * (np.pi / 2.0)) if t < 0.085 else 1.0
        cap_top = np.sin(np.clip((1.0 - t) / 0.04, 0.35, 1.0) * (np.pi / 2.0)) if t > 0.96 else 1.0
        cap_scale = cap_bottom * cap_top

        x_coords = r_x * cap_scale * np.cos(theta)
        z_coords = r_z * cap_scale * np.sin(theta)

        z_shift = -7.8 * flare
        x_shift = np.sin(tilt_rad) * (y - 4.0)

        # Curved condylar surface (medial condyle projects slightly more distally; notch recesses superiorly)
        distal_curve = 0.0
        if t < 0.11:
            w_d = 1.0 - t / 0.11
            medial_drop = 1.3 * (-lat_sign * np.cos(theta))
            notch_lift = 4.2 * np.exp(-((np.cos(theta) / 0.24) ** 2)) * np.maximum(0.0, -np.sin(theta))
            distal_curve = w_d * (3.2 * (np.cos(theta) ** 2 - 0.45) - medial_drop - notch_lift)

        grid[r, :, 0] = x_coords + x_shift
        grid[r, :, 1] = y - distal_curve
        grid[r, :, 2] = z_coords + z_shift

    _v, _n, _f = _build_grid_surface(grid, close_top=True, close_bottom=True)
    _vr, _nr = transform_yup_to_ras(_v, _n)
    return _vr, _nr, _f


def generate_tibia_mesh(params: KneeSSMParameters, side: str = "Left Knee") -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Generate watertight proximal tibia shaped as a true bicondylar plateau with medial/lateral concave facets,
    small central intercondylar eminence, anterior tibial tuberosity, triangular diaphysis, and capped distal shaft.
    """
    n_rings = 48
    n_theta = 64
    theta = np.linspace(0, 2 * np.pi, n_theta, endpoint=False)
    half_ml = params.tibial_ml_width_mm * 0.5
    half_ap = params.tibial_ap_depth_mm * 0.5

    grid = np.zeros((n_rings, n_theta, 3), dtype=np.float32)
    y_vals = np.linspace(-124.0, -params.joint_space_mm, n_rings)

    for r, y in enumerate(y_vals):
        dist = abs(y - (-params.joint_space_mm))
        t = dist / 120.0
        flare = np.exp(-((t / 0.23) ** 2))

        rx = 14.5 + (half_ml - 14.5) * flare
        rz = 14.2 + (half_ap - 14.2) * flare

        # Anterior tibial tuberosity (prominent bump below plateau) & triangular anterior crest
        tuberosity = 5.8 * np.exp(-(((t - 0.23) / 0.09) ** 2)) * (np.maximum(0.0, np.sin(theta)) ** 3.2)
        crest = 2.6 * t * (np.maximum(0.0, np.sin(theta)) ** 3)
        plateau_outline = 1.0 + 0.09 * flare * np.cos(2.0 * theta) - 0.06 * flare * np.exp(-((np.cos(theta) / 0.26) ** 2))

        # Keep plateau rim flat/broad (no cone narrowing!) while gently beveling top rim & distal shaft cap
        cap_top = np.sin(np.clip(t / 0.025, 0.72, 1.0) * (np.pi / 2.0)) if t < 0.025 else 1.0
        cap_bot = np.sin(np.clip((1.0 - t) / 0.04, 0.35, 1.0) * (np.pi / 2.0)) if t > 0.96 else 1.0
        cap_scale = cap_top * cap_bot

        x_coords = rx * plateau_outline * cap_scale * np.cos(theta)
        z_coords = (rz * cap_scale + tuberosity + crest) * np.sin(theta) - 2.0 * flare

        # True plateau top: posterior slope + gentle concave medial/lateral facets; central eminence applied in cap center
        slope_y = 0.0
        if t < 0.06:
            w_p = 1.0 - t / 0.06
            facet_dish = -1.2 * (np.cos(theta) ** 2) * (1.0 - np.exp(-((x_coords / 12.0) ** 2)))
            slope_y = w_p * (0.09 * z_coords + facet_dish)

        grid[r, :, 0] = x_coords
        grid[r, :, 1] = y + slope_y
        grid[r, :, 2] = z_coords

    v_arr, normals, f_arr = _build_grid_surface(grid, close_top=True, close_bottom=True)

    # Raise the central top-cap vertex slightly (+2.2 mm) to form the intercondylar eminence while preserving facets
    top_center_idx = len(v_arr) - 1
    v_arr[top_center_idx, 1] += 2.2
    # Recompute normals cleanly after adjusting eminence apex
    v0 = v_arr[f_arr[:, 0]]
    v1 = v_arr[f_arr[:, 1]]
    v2 = v_arr[f_arr[:, 2]]
    normals = np.zeros_like(v_arr)
    fn = np.cross(v1 - v0, v2 - v0)
    for k in range(3):
        np.add.at(normals, f_arr[:, k], fn)
    normals = normals / np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-6)
    v_ras, n_ras = transform_yup_to_ras(v_arr, normals)
    return v_ras, n_ras, f_arr


def generate_fibula_mesh(params: KneeSSMParameters, side: str = "Left Knee") -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Generate watertight separate lateral fibula anatomically positioned beside the posterolateral proximal tibia."""
    n_rings = 28
    n_theta = 28
    theta = np.linspace(0, 2 * np.pi, n_theta, endpoint=False)
    grid = np.zeros((n_rings, n_theta, 3), dtype=np.float32)
    lat_sign = 1.0 if "Left" in side else -1.0

    # Position fibula as a separate bone anatomically adjacent to the posterolateral tibial facet
    half_tib = params.tibial_ml_width_mm * 0.5
    head_x = lat_sign * (half_tib + 2.5)
    shaft_x = lat_sign * (half_tib + 5.0)
    y_vals = np.linspace(-122.0, -14.5, n_rings)

    for r, y in enumerate(y_vals):
        t = abs(y - (-14.5)) / 107.5
        flare = np.exp(-((t / 0.14) ** 2))
        rad = 5.4 + 5.8 * flare
        cap_top = np.sin(np.clip(t / 0.08, 0.25, 1.0) * (np.pi / 2.0)) if t < 0.08 else 1.0
        cap_bot = np.sin(np.clip((1.0 - t) / 0.05, 0.35, 1.0) * (np.pi / 2.0)) if t > 0.95 else 1.0
        cap = cap_top * cap_bot
        cx = head_x * flare + shaft_x * (1.0 - flare)
        grid[r, :, 0] = cx + rad * cap * np.cos(theta)
        grid[r, :, 1] = y
        grid[r, :, 2] = -12.5 + rad * cap * np.sin(theta)

    _v, _n, _f = _build_grid_surface(grid, close_top=True, close_bottom=True)
    _vr, _nr = transform_yup_to_ras(_v, _n)
    return _vr, _nr, _f


def generate_patella_mesh(params: KneeSSMParameters, side: str = "Left Knee") -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Generate a watertight shield-shaped patella seated cleanly anterior to the femoral trochlear groove."""
    n_rings = 18
    n_theta = 32
    phi = np.linspace(0.08, np.pi - 0.08, n_rings)
    theta = np.linspace(0, 2 * np.pi, n_theta, endpoint=False)
    grid = np.zeros((n_rings, n_theta, 3), dtype=np.float32)

    rx = params.femoral_ml_width_mm * 0.20
    ry = 16.5
    rz = 6.0
    pat_y = 26.0
    # Seat anterior to trochlear cortex (~half_ap - rollback + clearance)
    pat_z = params.femoral_ap_depth_mm * 0.5 + 3.2

    for r, p in enumerate(phi):
        sp, cp = np.sin(p), np.cos(p)
        taper = 0.78 + 0.22 * (1.0 + cp) * 0.5
        grid[r, :, 0] = rx * taper * sp * np.cos(theta)
        grid[r, :, 1] = pat_y + ry * cp
        z_local = rz * sp * np.sin(theta)
        z_local = np.where(np.sin(theta) > 0, z_local * 0.70, z_local * 1.15)
        grid[r, :, 2] = pat_z + z_local

    _v, _n, _f = _build_grid_surface(grid, close_top=True, close_bottom=True)
    _vr, _nr = transform_yup_to_ras(_v, _n)
    return _vr, _nr, _f


def write_mesh_files(
    verts: np.ndarray,
    normals: np.ndarray,
    faces: np.ndarray,
    out_dir: Path,
    stem: str,
    mesh_source: str = "X-ray-estimated",
    reconstruction_method: str = "OI-SSM-001+OI-REG-001",
    confidence_summary: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Persist Standard RAS mesh in Three.js JSON, Wavefront OBJ, and ASCII STL with topology & provenance metadata."""
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / f"{stem}.json"
    obj_path = out_dir / f"{stem}.obj"
    stl_path = out_dir / f"{stem}.stl"

    topo = verify_watertight_manifold(verts, faces)
    payload = {
        "vertices": np.round(verts.flatten(), 3).tolist(),
        "normals": np.round(normals.flatten(), 4).tolist(),
        "indices": faces.flatten().tolist(),
        "vertex_count": int(len(verts)),
        "face_count": int(len(faces)),
        "coordinate_frame": COORDINATE_FRAME,
        "mesh_source": mesh_source,
        "reconstruction_method": reconstruction_method,
        "version": MODEL_VERSION,
        "topology_report": topo,
        "confidence_metadata": confidence_summary or {},
    }
    json_path.write_text(json.dumps(payload), encoding="utf-8")

    obj_lines = [f"# OrthoIntelligence AI ({MODEL_ID}@{MODEL_VERSION}) - {stem}\n"]
    for v in verts:
        obj_lines.append(f"v {v[0]:.4f} {v[1]:.4f} {v[2]:.4f}\n")
    for vn in normals:
        obj_lines.append(f"vn {vn[0]:.4f} {vn[1]:.4f} {vn[2]:.4f}\n")
    for f in faces:
        a, b, c = f[0] + 1, f[1] + 1, f[2] + 1
        obj_lines.append(f"f {a}//{a} {b}//{b} {c}//{c}\n")
    obj_path.write_text("".join(obj_lines), encoding="utf-8")

    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    fn_norm = fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-6)

    stl_lines = [f"solid {stem}\n"]
    for idx in range(len(faces)):
        n = fn_norm[idx]
        p0, p1, p2 = v0[idx], v1[idx], v2[idx]
        stl_lines.append(f"  facet normal {n[0]:.5f} {n[1]:.5f} {n[2]:.5f}\n")
        stl_lines.append("    outer loop\n")
        stl_lines.append(f"      vertex {p0[0]:.4f} {p0[1]:.4f} {p0[2]:.4f}\n")
        stl_lines.append(f"      vertex {p1[0]:.4f} {p1[1]:.4f} {p1[2]:.4f}\n")
        stl_lines.append(f"      vertex {p2[0]:.4f} {p2[1]:.4f} {p2[2]:.4f}\n")
        stl_lines.append("    endloop\n")
        stl_lines.append("  endfacet\n")
    stl_lines.append(f"endsolid {stem}\n")
    stl_path.write_text("".join(stl_lines), encoding="utf-8")

    bbox = {
        "min": np.round(verts.min(axis=0), 2).tolist(),
        "max": np.round(verts.max(axis=0), 2).tolist(),
    }

    return {
        "json_path": str(json_path),
        "obj_path": str(obj_path),
        "stl_path": str(stl_path),
        "vertex_count": int(len(verts)),
        "face_count": int(len(faces)),
        "bounding_box": bbox,
        "coordinate_frame": COORDINATE_FRAME,
        "mesh_source": mesh_source,
        "reconstruction_method": reconstruction_method,
        "version": MODEL_VERSION,
        "topology_report": topo,
    }
