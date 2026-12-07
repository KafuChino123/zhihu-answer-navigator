import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
	ArrayBufferTarget,
	Muxer,
} from "/node_modules/mp4-muxer/build/mp4-muxer.mjs";

const duration = 6.8;
const rgb = (hex) => new T.Color(hex);
const vec = (x, y, z) => new T.Vector3(x, y, z);
const ease = (a, b, t) => T.MathUtils.smoothstep(t, a, b);
const mix = T.MathUtils.lerp;
const white = 0xfcfbfc;
const scene = new T.Scene();
scene.background = rgb(white);
const renderer = new T.WebGLRenderer({
	antialias: true,
	preserveDrawingBuffer: true,
});
renderer.setPixelRatio(1);
renderer.outputColorSpace = T.SRGBColorSpace;
renderer.toneMapping = T.NeutralToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.VSMShadowMap;
document.body.append(renderer.domElement);

const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 50);
const key = new T.DirectionalLight(0xfff4eb, 2.15);
key.position.set(-4.2, 8, 5.0);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.left = -6;
key.shadow.camera.right = 6;
key.shadow.camera.top = 6;
key.shadow.camera.bottom = -6;
key.shadow.camera.near = 0.5;
key.shadow.camera.far = 23;
key.shadow.normalBias = 0.025;
key.shadow.bias = -0.00025;
key.shadow.radius = 6;
key.shadow.blurSamples = 12;
scene.add(key, new T.HemisphereLight(0xfef9ff, 0xe2d3e5, 1.95));
const fill = new T.DirectionalLight(0xe9e3ff, 0.7);
fill.position.set(5, 4, -4);
scene.add(fill);

const ground = new T.Mesh(
	new T.PlaneGeometry(150, 150),
	new T.ShadowMaterial({ opacity: 0.038 }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const shadowCanvas = Object.assign(document.createElement("canvas"), {
	width: 128,
	height: 128,
});
const shadowContext = shadowCanvas.getContext("2d");
const gradient = shadowContext.createRadialGradient(64, 64, 3, 64, 64, 63);
gradient.addColorStop(0, "rgba(71,39,87,.31)");
gradient.addColorStop(0.35, "rgba(114,81,129,.18)");
gradient.addColorStop(1, "rgba(136,102,149,0)");
shadowContext.fillStyle = gradient;
shadowContext.fillRect(0, 0, 128, 128);
const shadowMap = new T.CanvasTexture(shadowCanvas);
shadowMap.colorSpace = T.SRGBColorSpace;
function contact(x, z, w, d, opacity = 1) {
	const mesh = new T.Mesh(
		new T.PlaneGeometry(w, d),
		new T.MeshBasicMaterial({
			map: shadowMap,
			transparent: true,
			depthWrite: false,
			opacity,
		}),
	);
	mesh.rotation.x = -Math.PI / 2;
	mesh.position.set(x, 0.003, z);
	scene.add(mesh);
	return mesh;
}

const grainCanvas = Object.assign(document.createElement("canvas"), {
	width: 128,
	height: 128,
});
const grainContext = grainCanvas.getContext("2d");
const grainPixels = grainContext.createImageData(128, 128);
let seed = 425;
for (let i = 0; i < grainPixels.data.length; i += 4) {
	seed = (seed * 1664525 + 1013904223) >>> 0;
	const value = 110 + Math.floor((seed / 2 ** 32) * 36);
	grainPixels.data[i] =
		grainPixels.data[i + 1] =
		grainPixels.data[i + 2] =
			value;
	grainPixels.data[i + 3] = 255;
}
grainContext.putImageData(grainPixels, 0, 0);
const grain = new T.CanvasTexture(grainCanvas);
grain.wrapS = grain.wrapT = T.RepeatWrapping;
grain.repeat.set(3, 3);
const material = (color, properties = {}) =>
	new T.MeshPhysicalMaterial({
		color,
		roughness: 0.72,
		specularIntensity: 0.29,
		...properties,
	});
const purple = material(0x7b2b5a, {
	roughness: 0.65,
	bumpMap: grain,
	bumpScale: 0.022,
});
const rimMaterial = material(0x873562, {
	roughness: 0.61,
	bumpMap: grain,
	bumpScale: 0.016,
});
const interior = material(0x562144, { side: T.BackSide });
const green = material(0x78964a, {
	roughness: 0.68,
	bumpMap: grain,
	bumpScale: 0.021,
});
const leafLight = material(0x98ae59, {
	roughness: 0.68,
	bumpMap: grain,
	bumpScale: 0.021,
});
const cream = material(0xfbf2e9, {
	roughness: 0.82,
	bumpMap: grain,
	bumpScale: 0.011,
});
const foxNose = material(0x332629, { roughness: 0.4 });
const innerEar = material(0xe8afad, { roughness: 0.73 });
const blush = material(0xe9aaa7);
const blue = material(0x2376dd, { roughness: 0.53 });
const blueTop = material(0x64a8f3, { roughness: 0.55 });
const blueInner = material(0x1856ab, { roughness: 0.65 });
const whiteInk = material(0xfff5e5);
const bronze = material(0x975f35, { metalness: 0.25, roughness: 0.49 });
const gold = material(0xc08b4a, { metalness: 0.28, roughness: 0.47 });
const glass = material(0xf7dfb3, {
	roughness: 0.38,
	emissive: 0xff9943,
	emissiveIntensity: 0,
});
const softPink = material(0xf2d8d6);
const paperLilac = material(0xdccae9);
const paperWarm = material(0xf6dfab);
const inkLavender = material(0x9e78aa);
const inkPeach = material(0xd89c7e);
const sphere = new T.SphereGeometry(1, 36, 28);

function group(parent, x = 0, y = 0, z = 0) {
	const item = new T.Group();
	item.position.set(x, y, z);
	parent.add(item);
	return item;
}
function mesh(parent, geometry, mat, x = 0, y = 0, z = 0) {
	const item = new T.Mesh(geometry, mat);
	item.position.set(x, y, z);
	item.castShadow = true;
	item.receiveShadow = true;
	parent.add(item);
	return item;
}
function ell(parent, mat, x, y, z, w, h, d) {
	const item = mesh(parent, sphere, mat, x, y, z);
	item.scale.set(w, h, d);
	return item;
}
function box(parent, mat, x, y, z, w, h, d, radius = 0.05) {
	return mesh(parent, new RoundedBoxGeometry(w, h, d, 4, radius), mat, x, y, z);
}
function ring(parent, mat, x, y, z, r, width) {
	return mesh(parent, new T.TorusGeometry(r, width, 12, 64), mat, x, y, z);
}
function tube(parent, mat, points, width) {
	return mesh(
		parent,
		new T.TubeGeometry(
			new T.CatmullRomCurve3(points.map((p) => vec(...p))),
			24,
			width,
			10,
			false,
		),
		mat,
	);
}

const boxX = -1.52;
const blueBox = group(scene, boxX, 0, 0.01);
contact(boxX, 0.01, 1.95, 1.55);
const boxBody = group(blueBox);
box(boxBody, blueInner, 0, 0.085, 0, 1.33, 0.17, 1.02, 0.065);
box(boxBody, blue, 0, 0.45, 0.485, 1.34, 0.79, 0.15, 0.085);
box(boxBody, blueInner, 0, 0.45, -0.477, 1.34, 0.79, 0.15, 0.085);
box(boxBody, blue, 0.59, 0.45, 0, 0.16, 0.79, 0.94, 0.068);
box(boxBody, blue, -0.59, 0.45, 0, 0.16, 0.79, 0.94, 0.068);
const markCanvas = Object.assign(document.createElement("canvas"), {
	width: 640,
	height: 280,
});
const markContext = markCanvas.getContext("2d");
markContext.font = '700 165px "PingFang SC", sans-serif';
markContext.textAlign = "center";
markContext.textBaseline = "middle";
markContext.fillStyle = "#fff";
markContext.fillText("知乎", 320, 140);
const markTexture = new T.CanvasTexture(markCanvas);
markTexture.colorSpace = T.SRGBColorSpace;
const mark = mesh(
	boxBody,
	new T.PlaneGeometry(1.16, 0.507),
	new T.MeshBasicMaterial({
		map: markTexture,
		transparent: true,
		depthWrite: false,
		toneMapped: false,
	}),
	0,
	0.43,
	0.566,
);
mark.castShadow = false;
mark.receiveShadow = false;
const hinge = group(blueBox, 0, 0.855, -0.49);
box(hinge, blueTop, 0, 0.074, 0.49, 1.38, 0.148, 1.07, 0.072);
box(hinge, blueInner, 0, -0.006, 0.48, 1.31, 0.045, 1.01, 0.022);

const shellX = 0.97;
const shellPivot = group(scene, shellX, 0, -0.26);
const shell = group(shellPivot, 0, 1.02, 0);
shell.scale.set(1.035, 1, 0.96);
contact(shellX, -0.19, 2.7, 2.05, 0.95);
const radius = 1.11;
const angle = 0.85;
function lathe(radius, start, material) {
	const shape = [];
	for (let i = 0; i <= 45; i++) {
		const theta = mix(Math.PI, start, i / 45);
		shape.push(
			new T.Vector2(radius * Math.sin(theta), radius * Math.cos(theta)),
		);
	}
	const model = mesh(shell, new T.LatheGeometry(shape, 88), material);
	model.rotation.x = Math.PI / 2;
	return model;
}
lathe(radius, angle, purple);
lathe(radius - 0.06, angle + 0.012, interior);
ring(
	shell,
	rimMaterial,
	0,
	0,
	radius * Math.cos(angle),
	radius * Math.sin(angle) - 0.017,
	0.045,
);
const print = group(shell, 0.68, -0.46, 0.718);
print.quaternion.setFromUnitVectors(
	vec(0, 0, 1),
	vec(0.58, -0.34, 0.74).normalize(),
);
ell(print, whiteInk, 0, -0.05, 0, 0.123, 0.078, 0.029);
ell(print, whiteInk, -0.106, 0.065, 0, 0.045, 0.057, 0.027).rotation.z = 0.29;
ell(print, whiteInk, 0, 0.108, 0, 0.05, 0.062, 0.025);
ell(print, whiteInk, 0.103, 0.067, 0, 0.044, 0.058, 0.026).rotation.z = -0.241;

const leaves = group(shell, 0, 1.0, 0);
ell(leaves, green, -0.32, 0.045, 0.05, 0.42, 0.14, 0.23).rotation.z = 0.27;
ell(leaves, green, 0.31, 0.075, -0.1, 0.43, 0.155, 0.25).rotation.z = -0.17;
ell(leaves, leafLight, -0.18, 0.055, 0.28, 0.38, 0.146, 0.218).rotation.y =
	0.48;
ell(leaves, leafLight, 0.22, 0.05, 0.28, 0.4, 0.14, 0.235).rotation.y = -0.48;
tube(
	leaves,
	green,
	[
		[0, 0.068, -0.066],
		[0.03, 0.19, -0.076],
		[0.11, 0.35, -0.1],
		[0.215, 0.42, -0.102],
	],
	0.091,
);
ell(leaves, green, 0.213, 0.418, -0.104, 0.088, 0.084, 0.087);

const lantern = group(scene);
const lanternShadow = contact(0.01, 1.18, 0.64, 0.56, 0.78);
const lanternRadii = [0.15, 0.203, 0.16];
const lanternHeights = [0.135, 0.322, 0.51];
box(lantern, bronze, 0, 0.066, 0, 0.345, 0.095, 0.345, 0.046);
ell(lantern, gold, 0, 0.128, 0, 0.172, 0.047, 0.172);
ell(lantern, glass, 0, 0.301, 0, 0.174, 0.2, 0.174);
for (let index = 0; index < 5; index++) {
	const a = (index * Math.PI * 2) / 5;
	tube(
		lantern,
		bronze,
		lanternRadii.map((r, i) => [
			Math.cos(a) * r,
			lanternHeights[i],
			Math.sin(a) * r,
		]),
		0.014,
	);
}
ell(lantern, bronze, 0, 0.492, 0, 0.179, 0.064, 0.179);
ell(lantern, gold, 0, 0.535, 0, 0.119, 0.061, 0.119);
ring(lantern, bronze, 0, 0.62, 0, 0.093, 0.024);
const flame = new T.PointLight(0xffbd6b, 0, 2.1, 2);
flame.position.set(0, 0.335, 0.205);
lantern.add(flame);

const cards = group(scene, 0.097, 0.0, 1.1);
contact(0.17, 1.2, 1.56, 0.94, 0.78);
function answer(mat, ink, x, y, z, rotation) {
	const card = group(cards, x, y, z);
	card.rotation.set(-0.26, 0, rotation);
	box(card, mat, 0, 0, 0, 1.04, 0.58, 0.057, 0.028);
	ell(card, ink, -0.31, 0.042, 0.041, 0.095, 0.095, 0.012);
	ell(card, mat, -0.31, 0.067, 0.052, 0.032, 0.032, 0.009);
	ell(card, mat, -0.31, 0.017, 0.052, 0.048, 0.021, 0.009);
	box(card, ink, 0.11, 0.08, 0.034, 0.387, 0.034, 0.017, 0.008);
	box(card, ink, 0.061, -0.008, 0.034, 0.29, 0.03, 0.017, 0.008);
	return card;
}
answer(paperLilac, inkLavender, -0.14, 0.396, -0.133, 0.16);
const selected = answer(paperWarm, inkPeach, 0.127, 0.403, -0.023, -0.18);
answer(softPink, inkLavender, -0.025, 0.31, 0.09, -0.08);

/* The fox stays on a single skeleton. Front paws share world-space contact targets with the props. */
const fox = group(scene);
const foxRig = group(fox);
foxRig.scale.setScalar(0.84);
const torso = ell(foxRig, cream, 0, 0.14, -0.08, 0.35, 0.337, 0.51);
const tail = group(foxRig, -0.03, 0.14, -0.45);
ell(tail, cream, 0, 0.14, -0.16, 0.2, 0.23, 0.3).rotation.x = 0.64;
ell(tail, cream, 0, 0.27, -0.29, 0.157, 0.176, 0.23).rotation.x = 0.62;
const head = group(foxRig, 0, 0.453, 0.268);
ell(head, cream, 0, 0, 0.0, 0.475, 0.386, 0.407);
ell(head, cream, 0, -0.118, 0.287, 0.359, 0.23, 0.254);
ell(head, foxNose, 0, -0.062, 0.516, 0.105, 0.061, 0.058);
function earGeometry(width, height, depth) {
	const shape = new T.Shape();
	shape.moveTo(-width * 0.53, 0);
	shape.quadraticCurveTo(
		-width * 0.34,
		height * 0.5,
		-width * 0.15,
		height * 0.89,
	);
	shape.quadraticCurveTo(0, height * 1.1, width * 0.16, height * 0.87);
	shape.quadraticCurveTo(width * 0.37, height * 0.47, width * 0.56, 0.012);
	shape.quadraticCurveTo(width * 0.14, -0.09, -width * 0.53, 0);
	const geometry = new T.ExtrudeGeometry(shape, {
		depth,
		bevelEnabled: true,
		bevelThickness: depth * 0.4,
		bevelSize: depth * 0.36,
		bevelSegments: 5,
		steps: 1,
		curveSegments: 12,
	});
	geometry.translate(0, 0, -depth / 2);
	return geometry;
}
for (const sign of [-1, 1]) {
	const ear = group(head, sign * 0.294, 0.242, -0.044);
	ear.rotation.set(-0.1, sign * 0.1, sign * -0.16);
	mesh(ear, earGeometry(0.322, 0.315, 0.112), cream);
	mesh(ear, earGeometry(0.205, 0.208, 0.034), innerEar, 0, 0.047, 0.069);
	ell(
		head,
		foxNose,
		sign * 0.202,
		0.027,
		0.345,
		0.052,
		0.074,
		0.032,
	).rotation.y = sign * 0.3;
	ell(
		head,
		blush,
		sign * 0.306,
		-0.071,
		0.322,
		0.064,
		0.036,
		0.014,
	).rotation.y = sign * 0.43;
}
const limbs = [];
for (const sign of [-1, 1]) {
	limbs.push({
		sign,
		fore: ell(foxRig, cream, 0, 0, 0, 0.13, 0.3, 0.127),
		paw: ell(foxRig, cream, 0, 0, 0, 0.137, 0.107, 0.157),
		hind: ell(foxRig, cream, sign * 0.217, -0.11, -0.26, 0.151, 0.143, 0.213),
	});
}
const foxShadow = contact(boxX, 0.04, 1.12, 0.75, 0.65);
const up = vec(0, 1, 0);
function arm(limb, contactWorld, weight, stretch) {
	const shoulder = vec(limb.sign * 0.235, 0.15, 0.21);
	const paw = vec(
		limb.sign * 0.25,
		-0.06 + stretch * 0.24,
		0.44 + stretch * 0.3,
	);
	if (weight > 0) paw.lerp(foxRig.worldToLocal(contactWorld.clone()), weight);
	const direction = paw.clone().sub(shoulder);
	limb.fore.position.copy(shoulder).lerp(paw, 0.53);
	limb.fore.quaternion.setFromUnitVectors(up, direction.clone().normalize());
	limb.fore.scale.set(0.111, direction.length() * 0.58 + 0.06, 0.109);
	limb.paw.position.copy(paw);
	limb.paw.rotation.y = limb.sign * 0.2;
	limb.hind.position.set(
		limb.sign * 0.217,
		-0.12 + stretch * 0.12,
		-0.26 - stretch * 0.24,
	);
	limb.hind.rotation.x = -0.24 - stretch * 0.49;
}

let width = 1440;
let height = 900;
let vertical = false;
function resize(w, h, mobile) {
	width = w;
	height = h;
	vertical = mobile;
	renderer.setSize(w, h, false);
}
function frame(seconds) {
	const t = Math.min(duration, Math.max(0, seconds));
	const lid = ease(0.45, 1.28, t);
	const shake =
		Math.sin((t - 0.2) * 29) * ease(0.2, 0.54, t) * (1 - ease(0.72, 1.15, t));
	hinge.rotation.x = -1.86 * lid - 0.57 * ease(1.45, 2.43, t) + 0.056 * shake;
	boxBody.rotation.z = 0.038 * shake;
	boxBody.position.y = 0.014 * shake;
	const launch = ease(0.84, 2.22, t);
	const takeoff = Math.sin(Math.PI * launch);
	const gather = ease(2.1, 2.9, t);
	let foxX = mix(boxX, 0.87, launch);
	let foxY = mix(0.062, 0.678, ease(0.39, 0.97, t));
	foxY = mix(foxY, 1.03, launch) + 1.24 * takeoff;
	let foxZ = mix(-0.32, 1.22, launch);
	foxX = mix(foxX, 0.952, gather);
	foxY = mix(foxY, 0.7, gather);
	foxZ = mix(foxZ, 0.284, gather);
	fox.position.set(foxX, foxY, foxZ);
	const moveYaw = mix(-0.12, 1.3, ease(0.73, 1.42, t));
	const turnIn = mix(moveYaw, 2.85, ease(1.51, 2.38, t));
	fox.rotation.y = mix(turnIn, 5.73, ease(2.38, 2.98, t));
	foxRig.rotation.z = 0.13 * takeoff;
	foxRig.rotation.x = -0.13 * takeoff;
	const squat = ease(2.18, 2.59, t) * (1 - ease(2.6, 2.96, t));
	torso.scale.y = 0.337 * (1 + 0.075 * takeoff - 0.11 * squat);
	tail.rotation.x = 0.34 * takeoff + 0.48 * gather;
	tail.position.z = -0.45 - 0.034 * gather;
	head.rotation.y = -0.1 * ease(3.08, 4.22, t);
	head.rotation.x =
		0.13 * ease(2.99, 3.73, t) -
		0.22 * ease(4.04, 4.97, t) +
		0.14 * ease(5.26, 6.1, t);
	head.rotation.z = 0.035 * Math.sin(t * 2.1);
	foxShadow.position.set(foxX, 0.004, foxZ);
	foxShadow.material.opacity =
		0.6 * (1 - takeoff * 0.82) * ease(0.83, 1.09, t) * (1 - ease(2.22, 2.8, t));

	const bump = ease(2.16, 2.34, t) * (1 - ease(2.42, 2.92, t));
	shellPivot.rotation.z =
		-0.082 * bump + 0.037 * ease(2.54, 2.68, t) * (1 - ease(2.7, 3.08, t));
	shellPivot.position.x = shellX + 0.053 * bump;
	leaves.rotation.z = 0.045 * Math.sin((t - 2.18) * 15) * bump;
	const lift = ease(3.68, 4.77, t);
	const swing = Math.sin((t - 3.68) * 12) * lift * (1 - ease(4.89, 5.69, t));
	lantern.position.set(
		mix(-0.482, 0.188, lift),
		mix(0.01, 0.91, lift) + 0.032 * swing,
		mix(0.93, 0.78, lift),
	);
	lantern.rotation.z = 0.115 * swing - 0.14 * lift;
	lanternShadow.material.opacity = 0.78 * (1 - lift);
	lanternShadow.position.x = lantern.position.x;
	lanternShadow.position.z = lantern.position.z;
	const light = ease(4.29, 4.75, t) * (1 + 0.028 * Math.sin((t - 4.4) * 8));
	flame.intensity = 4.15 * light;
	glass.emissiveIntensity = 0.81 * light;
	const pick = ease(4.95, 5.94, t);
	selected.position.set(
		0.127 - 0.11 * pick,
		0.403 + 0.36 * pick,
		-0.023 + 0.14 * pick,
	);
	selected.rotation.set(-0.26 + 0.2 * pick, 0, -0.18 + 0.19 * pick);
	const lampReach = ease(3.17, 3.68, t);
	const cardReach = ease(4.3, 4.96, t);
	scene.updateMatrixWorld(true);
	const lampHandle = lantern.localToWorld(vec(0.035, 0.637, 0.02));
	const cardCorner = selected.localToWorld(vec(0.393, 0.244, 0.06));
	arm(limbs[0], lampHandle, lampReach, takeoff);
	arm(limbs[1], cardCorner, cardReach, takeoff);

	camera.position.set(2.48, 3.74, 12.4);
	camera.lookAt(0.05, vertical ? 1.11 : 0.89, 0.0);
	const size = (vertical ? 6.82 : 6.26) * (1 - 0.035 * ease(0, duration, t));
	const aspect = width / height;
	camera.top = size * 0.5;
	camera.bottom = -size * 0.5;
	camera.left = -size * aspect * 0.5;
	camera.right = size * aspect * 0.5;
	camera.updateProjectionMatrix();
	renderer.render(scene, camera);
}

async function encodeVideo(w, h, mobile, fps = 30) {
	resize(w, h, mobile);
	const config = {
		codec: "avc1.420028",
		width: w,
		height: h,
		bitrate: mobile ? 1_700_000 : 2_600_000,
		framerate: fps,
		avc: { format: "avc" },
	};
	const support = await VideoEncoder.isConfigSupported(config);
	if (!support.supported) throw Error("H.264 encoding is unavailable");
	const target = new ArrayBufferTarget();
	const mux = new Muxer({
		target,
		video: { codec: "avc", width: w, height: h },
		fastStart: "in-memory",
	});
	let failure;
	const encoder = new VideoEncoder({
		output: (chunk, meta) => mux.addVideoChunk(chunk, meta),
		error: (error) => {
			failure = error;
		},
	});
	encoder.configure(config);
	for (let i = 0; i < Math.round(duration * fps); i++) {
		if (failure) throw failure;
		if (encoder.encodeQueueSize > 9) await encoder.flush();
		frame(i / fps);
		const packet = new VideoFrame(renderer.domElement, {
			timestamp: Math.round((i * 1e6) / fps),
			duration: Math.round(1e6 / fps),
		});
		encoder.encode(packet, { keyFrame: i % fps === 0 });
		packet.close();
	}
	await encoder.flush();
	encoder.close();
	mux.finalize();
	return await new Promise((resolve) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result.split(",")[1]);
		reader.readAsDataURL(new Blob([target.buffer], { type: "video/mp4" }));
	});
}
window.studio = { frame, resize, encodeVideo, duration };
resize(1440, 900, false);
frame(0);
