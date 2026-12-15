"""Millimetre-space manufacturing mesh shared by the two engine adapters."""
from array import array
from io import BufferedWriter
import math
import struct
import zipfile


def triangles(path):
    with open(path, "rb") as f:
        f.seek(80)
        count, = struct.unpack("<I", f.read(4))
        if not 0 < count <= 1000000:
            raise ValueError("Export needs between 1 and 1,000,000 triangles")
        for _ in range(count):
            data = struct.unpack("<12fH", f.read(50))
            yield data[3:6], data[6:9], data[9:12]
        if f.read(1):
            raise ValueError("Invalid STL length")


def manufacture(path, target):
    return validate(path, path.with_suffix(".3mf") if target in ("3mf", "bundle") else None)


def validate(path, archive=None):
    # Use exact STL float coordinates. This detects open edges and inconsistent
    # winding, but does not imply a watertight union of intersecting shells.
    # At most 3,000,000 vertex IDs or directed occurrences of any edge.
    # Two 22-bit fields therefore fit without collisions or counter carry.
    stride = 1 << 22
    vertices, edges = {}, {}
    faces = array("I") if archive else None
    low, high = [math.inf] * 3, [-math.inf] * 3
    count = degenerate = 0
    for a, b, c in triangles(path):
        count += 1
        # Collinear distinct vertices are also zero-area triangles.
        ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
        if ux * vy == uy * vx and uy * vz == uz * vy and uz * vx == ux * vz:
            degenerate += 1
        for vertex in (a, b, c):
            if vertex in vertices:
                continue
            vertices[vertex] = len(vertices)
            for i, x in enumerate(vertex):
                if not math.isfinite(x):
                    raise ValueError("The mesh contains a non-finite vertex")
                low[i], high[i] = min(x, low[i]), max(x, high[i])
        i, j, k = vertices[a], vertices[b], vertices[c]
        if faces is not None:
            faces.extend((i, j, k))
        for u, v in ((i, j), (j, k), (k, i)):
            if u < v:
                key = u * stride + v
                edges[key] = edges.get(key, 0) + stride
            else:
                key = v * stride + u
                edges[key] = edges.get(key, 0) + 1
    opened = winding = 0
    for value in edges.values():
        if value == stride + 1:
            continue
        forward, reverse = divmod(value, stride)
        opened += forward + reverse != 2
        winding += forward != reverse
    if faces is not None:
        del edges
        package(vertices, faces, archive)
    return dict(triangles=count, bounds=[low, high], degenerate=degenerate,
                openEdges=opened, windingErrors=winding)


def package(vertices, faces, target):
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml",
                         '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                         '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        archive.writestr("_rels/.rels",
                         '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                         '<Relationship Target="/3D/3dmodel.model" Id="rel0" '
                         'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        with BufferedWriter(archive.open("3D/3dmodel.model", "w"), 256 * 1024) as model:
            def emit(line):
                model.write(line.encode("ascii"))
            emit('<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
                 '<resources><object id="1" type="model"><mesh><vertices>')
            for x, y, z in vertices:
                emit(f'<vertex x="{x:.9g}" y="{y:.9g}" z="{z:.9g}"/>')
            emit('</vertices><triangles>')
            indices = iter(faces)
            for a, b, c in zip(indices, indices, indices, strict=True):
                emit(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>')
            emit('</triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
