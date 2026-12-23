"""Renders one layer of the wallet's icon with Blender (made with 5.3).

blender -b --factory-startup -P scene.py -- <jelly|gloss|seed> <out.png> [scene.blend]

The seed is a layer of its own, because the jelly would bend its outline.
build.mjs puts the layers together. With a third argument, the scene is also
saved, to look at or change in Blender.
"""

import itertools
import math
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

LAYER, OUT, *SAVE = sys.argv[sys.argv.index("--") + 1 :]
SAMPLES = {"jelly": 128, "gloss": 32, "seed": 48}[LAYER]

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def add(name, data):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def mesh_object(name, bm):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return add(name, mesh)


def smooth(obj):
    faces = obj.data.polygons
    faces.foreach_set("use_smooth", [True] * len(faces))


def material(obj, inputs):
    mat = bpy.data.materials.new(obj.name)
    mat.use_nodes = True
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    for key, value in inputs.items():
        bsdf.inputs[key].default_value = value
    return mat.node_tree


def area(at, size, power, size_y=None, color=(1, 1, 1)):
    light = bpy.data.lights.new("light", "AREA")
    light.energy, light.color, light.size = power, color, size
    light.shape = "RECTANGLE" if size_y else "DISK"
    if size_y:
        light.size_y = size_y
    obj = add("light", light)
    obj.location = at
    obj.rotation_euler = (-Vector(at)).to_track_quat("-Z", "Y").to_euler()
    obj.visible_transmission = False


# --- The jelly: a cuboctahedron standing on a corner of its hexagon outline,
# with round edges (the hull of small spheres at its corners).
ROUND = 0.22
corners = []
for a, b in itertools.product((-1, 1), repeat=2):
    corners += [Vector((a, b, 0)), Vector((a, 0, b)), Vector((0, a, b))]
face_camera = Vector((1, 1, 1)).rotation_difference(Vector((0, -1, 0))).to_matrix()
corners = [face_camera @ c.normalized() * (1 - ROUND * 0.85) for c in corners]
top = face_camera @ Vector((-1, 1, 0))
spin = Matrix.Rotation(math.atan2(top.z, top.x) - math.pi / 2, 3, "Y")
corners = [spin @ c for c in corners]

bm = bmesh.new()
for c in corners:
    bmesh.ops.create_icosphere(
        bm, subdivisions=4, radius=ROUND, matrix=Matrix.Translation(c)
    )
hull = bmesh.ops.convex_hull(bm, input=bm.verts)
inner = [v for v in hull["geom_interior"] if isinstance(v, bmesh.types.BMVert)]
bmesh.ops.delete(bm, geom=inner, context="VERTS")
jelly = mesh_object("jelly", bm)
remesh = jelly.modifiers.new("remesh", "REMESH")
remesh.mode, remesh.voxel_size = "VOXEL", 0.022
soften = jelly.modifiers.new("soften", "SMOOTH")
soften.factor, soften.iterations = 0.5, 14
evaluated = jelly.evaluated_get(bpy.context.evaluated_depsgraph_get())
mesh = bpy.data.meshes.new_from_object(evaluated)
jelly.modifiers.clear()
jelly.data = mesh
# A little puffed up, so the faces aren't dead flat.
radius = sum(v.co.length for v in mesh.vertices) / len(mesh.vertices)
for v in mesh.vertices:
    v.co = v.co.lerp(v.co.normalized() * radius, 0.07)
smooth(jelly)
jelly.rotation_euler = Euler([math.radians(d) for d in (-14, 16, 8)])

tree = material(
    jelly,
    {
        "Base Color": (1, 0.93, 0.95, 1),
        "Roughness": 0.02,
        "IOR": 1.12,
        "Transmission Weight": 1,
        "Coat Weight": 1,
        "Coat Roughness": 0.02,
        "Coat IOR": 1.5,
    },
)
if LAYER == "gloss":  # only what the surface mirrors, on black
    bsdf = tree.nodes["Principled BSDF"]
    bsdf.inputs["Transmission Weight"].default_value = 0
    bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1)
else:
    absorb = tree.nodes.new("ShaderNodeVolumeAbsorption")
    absorb.inputs["Color"].default_value = (0.86, 0.02, 0.2, 1)
    absorb.inputs["Density"].default_value = 0.62
    scatter = tree.nodes.new("ShaderNodeVolumeScatter")
    scatter.inputs["Color"].default_value = (1, 0.12, 0.3, 1)
    scatter.inputs["Density"].default_value = 0.15
    both = tree.nodes.new("ShaderNodeAddShader")
    tree.links.new(absorb.outputs[0], both.inputs[0])
    tree.links.new(scatter.outputs[0], both.inputs[1])
    tree.links.new(both.outputs[0], tree.nodes["Material Output"].inputs["Volume"])

# --- The seed: round all the way to its tip (a hollow there makes it a water
# drop), with three grooves on the side that shows.
STEPS, AROUND = 160, 256


def groove(angle, z):
    depth = 0
    for at in (-0.62, 0, 0.62):
        off = (angle - (1.5 * math.pi + at) + math.pi) % (2 * math.pi) - math.pi
        depth += 0.13 * math.exp(-((off / 0.085) ** 2))
    return 1 - depth * min(1, max(0, (1 - abs(z * 1.12)) * 2.2))


bm = bmesh.new()
rings = []
for i in range(STEPS + 1):
    t = math.pi * i / STEPS
    r, z = math.sin(t) * math.sin(t / 2) ** 0.72 * 0.70, -math.cos(t)
    ring = []
    for j in range(AROUND):
        angle = 2 * math.pi * j / AROUND
        k = r * groove(angle, z)
        ring.append(bm.verts.new((k * math.cos(angle), k * 0.8 * math.sin(angle), -z)))
    rings.append(ring)
for one, two in zip(rings, rings[1:]):
    for j in range(AROUND):
        k = (j + 1) % AROUND
        bm.faces.new((one[j], one[k], two[k], two[j]))
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
seed = mesh_object("seed", bm)
smooth(seed)
seed.scale = [0.53] * 3
seed.rotation_euler = Euler((math.radians(8), math.radians(-20), 0))
seed.location = (0.12, -0.1, -0.09)
material(
    seed,
    {
        "Base Color": (0.93, 0.62, 0.36, 1),
        "Roughness": 0.32,
        "Subsurface Weight": 0.25,
        "Subsurface Radius": (0.2, 0.08, 0.05),
        "Subsurface Scale": 0.5,
    },
)

jelly.hide_render = LAYER == "seed"
seed.hide_render = LAYER != "seed"

# --- Lights. The two on the jelly are also its small glints.
area((-2.2, -3.2, 3.6), 2.6, 189)
area((3.0, -1.5, 0.6), 0.7, 27, size_y=2.4)
if LAYER == "seed":
    area((-2.0, -3.0, 3.4), 1.6, 120)
    area((2.4, -1.2, -2.6), 2.0, 110, color=(1, 0.18, 0.32))
    area((0, -5, 0), 3, 25, color=(1, 0.8, 0.8))

# --- The world. Through the jelly: crimson, and bright from above, which it
# turns over, so the light gathers at the bottom. Mirrored: almost dark, with a
# soft light where each of three faces shows it to the camera.
world = bpy.data.worlds.new("world")
scene.world = world
world.use_nodes = True
nodes, links = world.node_tree.nodes, world.node_tree.links
direction = nodes.new("ShaderNodeTexCoord").outputs["Generated"]


def math_node(operation, a, b):
    node = nodes.new("ShaderNodeMath")
    node.operation = operation
    for slot, value in zip(node.inputs, (a, b)):
        if isinstance(value, (int, float)):
            slot.default_value = value
        else:
            links.new(value, slot)
    return node.outputs[0]


split = nodes.new("ShaderNodeSeparateXYZ")
links.new(direction, split.inputs[0])
ramp = nodes.new("ShaderNodeValToRGB")
links.new(math_node("MULTIPLY_ADD", split.outputs["Z"], 0.5), ramp.inputs[0])
ramp.inputs[0].links[0].from_node.inputs[2].default_value = 0.5
stops = ramp.color_ramp.elements
stops.new(0.54)
for stop, at, color, power in zip(
    stops,
    (0.44, 0.54, 0.62),
    ((0.66, 0.006, 0.13), (0.86, 0.02, 0.18), (1.0, 0.22, 0.42)),
    (0.95, 0.95, 1.9),
):
    stop.position = at
    stop.color = (*(c * power for c in color), 1)

faces = []
for a, b, c in itertools.combinations(corners, 3):
    normal = (b - a).cross(c - a)
    if normal.length < 1e-6:
        continue
    normal.normalize()
    if normal.dot(a) < 0:
        normal = -normal
    if all(normal.dot(v - a) < 1e-4 for v in corners):
        faces.append(jelly.rotation_euler.to_matrix() @ normal)
faces = [f for f in faces if f.y < -0.15]

sheen = 0
for towards, shift, width, power in (
    ((-0.6, -0.5, 0.6), (0.05, 0, 0.3), 0.6, 6.5),
    ((0, -1, 0.1), (0, 0, 0.4), 0.42, 1.5),
    ((0.3, -0.6, -0.6), (0, 0, 0.25), 0.5, 0.3),
):
    face = max(faces, key=lambda f: f.dot(Vector(towards).normalized()))
    view = Vector((0, 1, 0))
    mirrored = (view - 2 * view.dot(face) * face).normalized() + Vector(shift)
    dot = nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    links.new(direction, dot.inputs[0])
    dot.inputs[1].default_value = mirrored.normalized()
    spot = nodes.new("ShaderNodeMapRange")
    spot.interpolation_type = "SMOOTHERSTEP"
    links.new(dot.outputs["Value"], spot.inputs[0])
    spot.inputs[1].default_value = math.cos(width)
    spot.inputs[2].default_value = 1
    spot.inputs[4].default_value = power
    sheen = math_node("ADD", spot.outputs[0], sheen)

mirror = nodes.new("ShaderNodeCombineColor")
for slot, base in zip(mirror.inputs, (0.10, 0.03, 0.05)):
    links.new(math_node("ADD", sheen, base), slot)
mix = nodes.new("ShaderNodeMix")
mix.data_type = "RGBA"
through = nodes.new("ShaderNodeLightPath").outputs["Is Transmission Ray"]
links.new(through, mix.inputs[0])
links.new(mirror.outputs[0], mix.inputs[6])
links.new(ramp.outputs[0], mix.inputs[7])
links.new(mix.outputs[2], nodes["Background"].inputs[0])

# --- Camera and render
camera = add("camera", bpy.data.cameras.new("camera"))
camera.data.lens = 110
camera.location = (0, -6.6, 0)
camera.rotation_euler = (math.pi / 2, 0, 0)
scene.camera = camera

scene.render.engine = "CYCLES"
preferences = bpy.context.preferences.addons["cycles"].preferences
for kind in ("OPTIX", "HIP", "CUDA", "ONEAPI", "METAL"):
    try:
        preferences.compute_device_type = kind
    except TypeError:  # not on this system
        continue
    preferences.refresh_devices()
    if any(d.type == kind for d in preferences.devices):
        for d in preferences.devices:
            d.use = d.type == kind
        scene.cycles.device = "GPU"
        break
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = True
# Fewer bounces leave black patches at the jelly's edges.
scene.cycles.max_bounces = 48
scene.cycles.transmission_bounces = 40
scene.cycles.glossy_bounces = 32
scene.cycles.volume_bounces = 4
scene.view_settings.view_transform = "Standard"
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = 1024
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.filepath = OUT
if SAVE:
    bpy.ops.wm.save_as_mainfile(filepath=SAVE[0])
bpy.ops.render.render(write_still=True)
