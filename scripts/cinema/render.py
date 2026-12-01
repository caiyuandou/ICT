import argparse
import json
import math
import statistics
import sys
import time
from pathlib import Path

import bpy
from mathutils import Vector


def arguments():
    parser = argparse.ArgumentParser(description="Render a local scanned actor in Blender Cycles.")
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--shot", choices=("full", "portrait", "back"), default="full")
    parser.add_argument("--lighting", choices=("studio", "daylight"), default="studio")
    parser.add_argument("--earring", choices=("none", "pearl"), default="none")
    parser.add_argument("--samples", type=int, default=192)
    parser.add_argument("--height", type=int, default=2048)
    parser.add_argument("--engine", choices=("OPTIX", "CUDA", "CPU"), default="OPTIX")
    parser.add_argument("--scene", type=Path)
    parser.add_argument("--exr", type=Path)
    parser.add_argument("--inspect", action="store_true")
    return parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])


def asset_path(root, name):
    file = (root / name).resolve(strict=True)
    file.relative_to(root)
    return file


def import_actor(file, settings):
    if file.suffix.lower() == ".blend":
        bpy.ops.wm.open_mainfile(filepath=str(file), load_ui=False, use_scripts=False)
        meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and not obj.hide_render]
        allow = settings.get("meshNames")
        if allow:
            meshes = [obj for obj in meshes if obj.name in allow]
        for obj in bpy.context.scene.objects:
            if obj.type == "MESH":
                obj.hide_render = obj not in meshes
    else:
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.delete(use_global=False)
        if file.suffix.lower() in {".glb", ".gltf"}:
            bpy.ops.import_scene.gltf(filepath=str(file))
        elif file.suffix.lower() == ".obj":
            bpy.ops.wm.obj_import(
                filepath=str(file),
                forward_axis=settings.get("forwardAxis", "NEGATIVE_Z"),
                up_axis=settings.get("upAxis", "Y"),
            )
        elif file.suffix.lower() == ".fbx":
            bpy.ops.import_scene.fbx(filepath=str(file))
        else:
            raise ValueError("Expected BLEND, GLB, GLTF, OBJ or FBX.")
        meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and not obj.hide_render]
    if not meshes:
        raise ValueError("The source scene has no renderable mesh.")
    for obj in list(bpy.context.scene.objects):
        if obj.type in {"LIGHT", "CAMERA"}:
            bpy.data.objects.remove(obj, do_unlink=True)
    return meshes


def relink_images(source):
    for image in list(bpy.data.images):
        if image.source != "FILE" or image.packed_file:
            continue
        filename = Path(image.filepath.replace("\\", "/")).name
        for candidate in (source.parent / filename, source.parent / "tex" / filename):
            if candidate.is_file():
                replacement = bpy.data.images.load(str(candidate), check_existing=True)
                replacement.colorspace_settings.name = image.colorspace_settings.name
                if replacement != image:
                    image.user_remap(replacement)
                break


def world_bounds(meshes):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    corners = []
    for obj in meshes:
        evaluated = obj.evaluated_get(depsgraph)
        corners.extend(evaluated.matrix_world @ Vector(co) for co in evaluated.bound_box)
    return (
        Vector([min(co[i] for co in corners) for i in range(3)]),
        Vector([max(co[i] for co in corners) for i in range(3)]),
    )


def set_orientation(meshes, settings):
    minimum, maximum = world_bounds(meshes)
    height = float(settings.get("heightMeters", 1.72))
    if maximum.z <= minimum.z or height <= 0:
        raise ValueError("The actor has an invalid body height.")
    parent = bpy.data.objects.new("Actor root", None)
    bpy.context.scene.collection.objects.link(parent)
    roots = set()
    for obj in meshes:
        while obj.parent:
            obj = obj.parent
        roots.add(obj)
    for obj in roots:
        transform = obj.matrix_world.copy()
        obj.parent = parent
        obj.matrix_world = transform
    ratio = height / (maximum.z - minimum.z)
    parent.scale = (ratio, ratio, ratio)
    parent.rotation_euler.z = math.radians(float(settings.get("yawDegrees", 0)))
    center = Vector(((minimum.x + maximum.x) / 2, (minimum.y + maximum.y) / 2, minimum.z))
    parent.location = -(parent.rotation_euler.to_matrix() @ center) * ratio
    bpy.context.view_layer.update()
    return height


def shoot_report(meshes, height):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    head = []
    for obj in meshes:
        evaluated = obj.evaluated_get(depsgraph)
        step = max(1, len(evaluated.data.vertices) // 16000)
        for index in range(0, len(evaluated.data.vertices), step):
            coord = evaluated.matrix_world @ evaluated.data.vertices[index].co
            if height * 0.885 < coord.z < height * 0.977:
                head.append(coord)
    head_x = statistics.median(point.x for point in head) if head else 0
    head_y = statistics.median(point.y for point in head) if head else 0
    return {
        "height": height, "headX": head_x, "headY": head_y,
        "meshes": [{"name": obj.name, "vertices": len(obj.data.vertices),
                    "materials": [slot.name for slot in obj.material_slots]} for obj in meshes],
        "textures": [{"name": image.name, "pixels": list(image.size)} for image in bpy.data.images
                     if image.type == "IMAGE" and image.size[0] > 1],
    }


def apply_textures(meshes, settings, root):
    mappings = settings.get("materials", {})
    imported = {slot.material for obj in meshes for slot in obj.material_slots if slot.material}
    for material in imported:
        maps = mappings.get(material.name)
        if not maps:
            continue
        material.use_nodes = True
        nodes = material.node_tree.nodes
        links = material.node_tree.links
        surface = next((node for node in nodes if node.type == "BSDF_PRINCIPLED"), None)
        if surface is None:
            continue
        for key, socket in [("albedo", "Base Color"), ("roughness", "Roughness"), ("metallic", "Metallic"), ("alpha", "Alpha")]:
            if key not in maps:
                continue
            image = nodes.new("ShaderNodeTexImage")
            image.label = key
            image.image = bpy.data.images.load(str(asset_path(root, maps[key])), check_existing=True)
            image.image.colorspace_settings.name = "sRGB" if key == "albedo" else "Non-Color"
            links.new(image.outputs["Color"], surface.inputs[socket])
        if "normal" in maps:
            image = nodes.new("ShaderNodeTexImage")
            image.label = "Tangent-space normal"
            image.image = bpy.data.images.load(str(asset_path(root, maps["normal"])), check_existing=True)
            image.image.colorspace_settings.name = "Non-Color"
            normal = nodes.new("ShaderNodeNormalMap")
            normal.inputs["Strength"].default_value = float(maps.get("normalStrength", 0.8))
            links.new(image.outputs["Color"], normal.inputs["Color"])
            links.new(normal.outputs["Normal"], surface.inputs["Normal"])
        if "skinMask" in maps:
            image = nodes.new("ShaderNodeTexImage")
            image.image = bpy.data.images.load(str(asset_path(root, maps["skinMask"])), check_existing=True)
            image.image.colorspace_settings.name = "Non-Color"
            scatter = nodes.new("ShaderNodeMath")
            scatter.operation = "MULTIPLY"
            scatter.inputs[1].default_value = 0.17
            links.new(image.outputs["Color"], scatter.inputs[0])
            links.new(scatter.outputs[0], surface.inputs["Subsurface Weight"])
            surface.inputs["Subsurface Scale"].default_value = 0.012


def validate_textures(meshes):
    materials = {slot.material for obj in meshes for slot in obj.material_slots if slot.material}
    for material in materials:
        if not material.use_nodes:
            continue
        seen = set()
        pending = [node for node in material.node_tree.nodes if node.type == "OUTPUT_MATERIAL" and node.is_active_output]
        while pending:
            node = pending.pop()
            if node.name in seen:
                continue
            seen.add(node.name)
            if node.type == "TEX_IMAGE" and (node.image is None or node.image.size[0] < 2):
                raise ValueError("Missing texture on material " + material.name + ": " + node.name)
            pending.extend(link.from_node for socket in node.inputs for link in socket.links)


def add_pearl_stud(anchors):
    if not anchors:
        raise ValueError("This actor has no calibrated earring anchors.")
    nacre = bpy.data.materials.new("Pearl nacre")
    nacre.use_nodes = True
    surface = nacre.node_tree.nodes["Principled BSDF"]
    surface.inputs["Base Color"].default_value = (0.88, 0.79, 0.67, 1)
    surface.inputs["Roughness"].default_value = 0.22
    surface.inputs["IOR"].default_value = 1.53
    surface.inputs["Coat Weight"].default_value = 0.43
    surface.inputs["Coat Roughness"].default_value = 0.21
    surface.inputs["Subsurface Weight"].default_value = 0.06
    surface.inputs["Subsurface Scale"].default_value = 0.0016
    if "Thin Film Thickness" in surface.inputs:
        surface.inputs["Thin Film Thickness"].default_value = 190
        surface.inputs["Thin Film IOR"].default_value = 1.34
    for anchor in anchors:
        radius = 0.00365
        point = Vector(anchor["position"])
        normal = Vector(anchor["normal"]).normalized()
        bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=radius,
                                            location=point + normal * (radius * 0.72))
        pearl = bpy.context.object
        pearl.name = "Pearl stud"
        pearl.data.materials.append(nacre)
        for polygon in pearl.data.polygons:
            polygon.use_smooth = True


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def area_light(scene, name, location, target, watts, color, size, shape="DISK", height=None):
    light = bpy.data.lights.new(name, "AREA")
    light.energy = watts
    light.color = color
    light.shape = shape
    light.size = size
    if height is not None:
        light.size_y = height
    obj = bpy.data.objects.new(name, light)
    scene.collection.objects.link(obj)
    obj.location = location
    aim(obj, target)


def cyclorama(scene, color):
    profile = [(0.001, -0.004), (3.3, -0.004)]
    for index in range(1, 25):
        angle = index * math.pi / 48
        profile.append((3.3 + 3.0 * math.sin(angle), -0.004 + 3.0 * (1 - math.cos(angle))))
    profile.append((6.3, 9))
    divisions = 128
    vertices = []
    for radius, z in profile:
        vertices.extend((radius * math.cos(i * math.tau / divisions),
                         radius * math.sin(i * math.tau / divisions), z) for i in range(divisions))
    faces = []
    for row in range(len(profile) - 1):
        for i in range(divisions):
            a, b = row * divisions + i, row * divisions + (i + 1) % divisions
            faces.append((a, a + divisions, b + divisions, b))
    mesh = bpy.data.meshes.new("Seamless backdrop geometry")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    for face in mesh.polygons:
        face.use_smooth = True
    backdrop = bpy.data.objects.new("Seamless backdrop", mesh)
    scene.collection.objects.link(backdrop)
    material = bpy.data.materials.new("Neutral matte backdrop")
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = 0.7
    mesh.materials.append(material)


def stage_lighting(scene, mode, rear):
    scene.world = bpy.data.worlds.new("Studio ambient")
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes["Background"]
    background.inputs["Color"].default_value = (0.38, 0.44, 0.52, 1)
    background.inputs["Strength"].default_value = 0.20
    cyclorama(scene, (0.16, 0.185, 0.205) if mode == "studio" else (0.34, 0.36, 0.37))

    side = -1 if rear else 1
    focus = (0, 0, 1.12)
    if mode == "studio":
        area_light(scene, "Key softbox", (-2.45 * side, -3.0 * side, 3.65), focus,
                   690, (1, 0.87, 0.76), 2.6, "RECTANGLE", 3.1)
        area_light(scene, "Fill bounce", (2.2 * side, -1.85 * side, 2.18), focus,
                   120, (0.79, 0.87, 1), 2.3)
        area_light(scene, "Rim strip", (1.35 * side, 2.1 * side, 3.05), focus,
                   500, (0.83, 0.91, 1), 1.7, "RECTANGLE", 2.6)
    else:
        area_light(scene, "Window key", (-2.4 * side, -2.1 * side, 3.4), focus,
                   850, (0.83, 0.92, 1), 3.4, "RECTANGLE", 4.2)
        area_light(scene, "Warm room bounce", (2.5 * side, -1 * side, 2.0), focus,
                   230, (1, 0.9, 0.75), 3.2)
        area_light(scene, "Window rim", (1.8 * side, 2.4 * side, 2.9), focus,
                   280, (1, 0.96, 0.88), 2.6)


def frame_camera(scene, shot, sizing, settings, height_px):
    height = sizing["height"]
    depth = height / 1.72
    camera_data = bpy.data.cameras.new("Portrait lens")
    camera = bpy.data.objects.new("Portrait camera", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera_data.sensor_fit = "VERTICAL"
    camera_data.sensor_height = 24
    camera_data.lens = 92 if shot == "portrait" else 59
    angle = math.radians({"full": 12, "portrait": 12, "back": 169}[shot])
    if shot == "portrait":
        offset = settings.get("portraitOffset", [0, 0, 0])
        target = Vector((sizing["headX"] + offset[0], sizing["headY"] + offset[1], height * 0.919 + offset[2]))
        distance = 1.76 * depth
        rise = 0.016
    else:
        target = Vector((0, 0, height * 0.50))
        distance = 4.80 * depth
        rise = 0.38 * depth
    camera.location = target + Vector((math.sin(angle) * distance, -math.cos(angle) * distance, rise))
    aim(camera, target)
    camera_data.dof.use_dof = True
    camera_data.dof.focus_distance = (camera.location - target).length - (0.076 if shot == "portrait" else 0)
    camera_data.dof.aperture_fstop = 7.1 if shot == "portrait" else 9
    camera_data.dof.aperture_blades = 9
    scene.render.resolution_y = height_px
    scene.render.resolution_x = int(height_px * (0.82 if shot == "portrait" else 0.745))
    scene.render.resolution_percentage = 100


def configure_cycles(scene, samples, engine):
    scene.render.engine = "CYCLES"
    devices = []
    if engine != "CPU":
        preferences = bpy.context.preferences.addons["cycles"].preferences
        preferences.compute_device_type = engine
        preferences.refresh_devices()
        for device in preferences.devices:
            device.use = device.type == engine
            if device.use:
                devices.append(device.name)
        if not devices:
            raise RuntimeError("The requested Cycles device is unavailable: " + engine)
        scene.cycles.device = "GPU"
    else:
        scene.cycles.device = "CPU"
        devices.append("CPU")
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.012
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPTIX" if engine == "OPTIX" else "OPENIMAGEDENOISE"
    scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    scene.cycles.max_bounces = 12
    scene.cycles.diffuse_bounces = 5
    scene.cycles.glossy_bounces = 6
    scene.cycles.transmission_bounces = 8
    scene.cycles.transparent_max_bounces = 16
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.48
    scene.render.film_transparent = False
    return devices


def main():
    start = time.monotonic()
    args = arguments()
    manifest = args.manifest.resolve(strict=True)
    args.output = args.output.resolve()
    if args.scene:
        args.scene = args.scene.resolve()
    if args.exr:
        args.exr = args.exr.resolve()
    settings = json.loads(manifest.read_text(encoding="utf-8-sig"))
    model = asset_path(manifest.parent, settings["source"])
    actor = import_actor(model, settings)
    relink_images(model)
    height = set_orientation(actor, settings)
    apply_textures(actor, settings, manifest.parent)
    validate_textures(actor)
    sizing = shoot_report(actor, height)
    print("ACTOR_REPORT " + json.dumps(sizing), flush=True)
    if args.inspect:
        return
    scene = bpy.context.scene
    if args.earring == "pearl":
        add_pearl_stud(settings.get("earringAnchors"))
    stage_lighting(scene, args.lighting, args.shot == "back")
    frame_camera(scene, args.shot, sizing, settings, args.height)
    devices = configure_cycles(scene, args.samples, args.engine)
    print("CYCLES_DEVICES " + json.dumps(devices), flush=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(args.output)
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "16"
    if args.scene:
        args.scene.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(args.scene), compress=True)
    bpy.ops.render.render(write_still=True)
    if args.exr:
        args.exr.parent.mkdir(parents=True, exist_ok=True)
        scene.render.image_settings.file_format = "OPEN_EXR"
        scene.render.image_settings.color_depth = "16"
        bpy.data.images["Render Result"].save_render(str(args.exr), scene=scene)
    report = {
        "engine": "Cycles", "backend": args.engine, "devices": devices, "version": bpy.app.version_string,
        "camera": args.shot, "lighting": args.lighting, "earring": args.earring, "samples": args.samples,
        "width": scene.render.resolution_x, "height": scene.render.resolution_y,
        "seconds": round(time.monotonic() - start, 2), "actor": settings.get("name", "Scanned actor"),
    }
    args.output.with_suffix(".json").write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
    print("RENDER_REPORT " + json.dumps(report), flush=True)


main()
