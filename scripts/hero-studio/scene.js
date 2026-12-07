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
function shellColorMap() {
	const canvas = Object.assign(document.createElement("canvas"), {
		width: 2048,
		height: 1024,
	});
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "#7b2b5a";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	// The lathe's U axis runs around the opening. On the right flank it points up.
	ctx.translate(603, 116);
	ctx.rotate(Math.PI / 2);
	ctx.fillStyle = "#fff5e5";
	for (const [x, y, rx, ry, tilt] of [
		[0, 17, 46, 20, 0],
		[-43, -18, 14, 16, -0.3],
		[0, -29, 15, 17, 0],
		[43, -18, 14, 16, 0.3],
	]) {
		ctx.beginPath();
		ctx.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
		ctx.fill();
	}
	const texture = new T.CanvasTexture(canvas);
	texture.colorSpace = T.SRGBColorSpace;
	return texture;
}
const purple = material(0xffffff, {
	map: shellColorMap(),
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
const cream = material(0xfbf9f5, {
	roughness: 0.82,
	bumpMap: grain,
	bumpScale: 0.011,
});
const foxNose = material(0x211e21, { roughness: 0.68 });
const blue = material(0x2376dd, { roughness: 0.53 });
const blueTop = material(0x64a8f3, { roughness: 0.55 });
const blueInner = material(0x1856ab, { roughness: 0.65 });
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

const cards = group(scene, 1.43, 0, 0.9);
contact(cards.position.x, cards.position.z, 1.56, 0.94, 0.78);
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
answer(softPink, inkLavender, -0.025, 0.31, 0.09, -0.08);
const selected = answer(paperWarm, inkPeach, 0.105, 0.36, 0.19, -0.1);

/* The fox stays on a single skeleton. Front paws share world-space contact targets with the props. */
const fox = group(scene);
const foxRig = group(fox);
foxRig.scale.setScalar(0.84);
// The character sheet gives Liu Kanshan one continuous outline from ear to hip.
const coat = group(foxRig);
box(coat, cream, 0, 0.48, 0, 0.82, 1.09, 0.67, 0.19);
const tail = ell(foxRig, cream, 0, 0.12, -0.35, 0.13, 0.14, 0.19);
box(coat, cream, 0, 0.72, 0.38, 0.41, 0.29, 0.53, 0.12);
ell(coat, foxNose, 0, 0.755, 0.632, 0.195, 0.169, 0.125);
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
	const ear = group(coat, sign * 0.268, 0.965, -0.03);
	ear.rotation.z = sign * -0.24;
	mesh(ear, earGeometry(0.275, 0.21, 0.12), cream);
	ell(coat, foxNose, sign * 0.267, 0.807, 0.328, 0.041, 0.045, 0.027);
}
const limbs = [];
const legSegment = 0.38;
for (const sign of [-1, 1]) {
	limbs.push({
		sign,
		upper: ell(foxRig, cream, 0, 0, 0, 0.135, legSegment / 2 + 0.045, 0.13),
		fore: ell(foxRig, cream, 0, 0, 0, 0.105, legSegment / 2 + 0.045, 0.108),
		paw: ell(foxRig, cream, 0, 0, 0, 0.137, 0.107, 0.157),
		hind: ell(foxRig, cream, sign * 0.217, -0.11, -0.26, 0.151, 0.143, 0.213),
	});
}
const foxShadow = contact(boxX, 0.04, 1.12, 0.75, 0.65);
const up = vec(0, 1, 0);
function arm(limb, contactWorld, weight, stretch) {
	const shoulder = vec(limb.sign * 0.29, 0.53, 0.195);
	coat.localToWorld(shoulder);
	foxRig.worldToLocal(shoulder);
	const paw = vec(
		limb.sign * 0.25,
		0.25 + stretch * 0.24,
		0.44 + stretch * 0.3,
	);
	if (weight > 0) paw.lerp(foxRig.worldToLocal(contactWorld.clone()), weight);
	const direction = paw.clone().sub(shoulder);
	const reach = Math.min(direction.length(), 2 * legSegment);
	direction.normalize();
	paw.copy(shoulder).addScaledVector(direction, reach);
	// Fold the elbow back and slightly out, keeping both bones the same length.
	const bend = vec(limb.sign * 0.32, -0.25, -1);
	bend.addScaledVector(direction, -bend.dot(direction)).normalize();
	const elbow = shoulder.clone().lerp(paw, 0.5);
	elbow.addScaledVector(bend, Math.sqrt(legSegment ** 2 - (reach / 2) ** 2));
	limb.upper.position.copy(shoulder).lerp(elbow, 0.5);
	limb.upper.quaternion.setFromUnitVectors(
		up,
		elbow.clone().sub(shoulder).normalize(),
	);
	limb.fore.position.copy(elbow).lerp(paw, 0.5);
	limb.fore.quaternion.setFromUnitVectors(
		up,
		paw.clone().sub(elbow).normalize(),
	);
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
const jumpStart = 1.1;
const touchDown = 2.18;
const seated = 2.39;
const jump = new T.CubicBezierCurve3(
	vec(boxX + 0.12, 1.04, 0.56),
	vec(-0.95, 2.88, 0.94),
	vec(1.17, 2.32, 2.08),
	vec(0.89, 0.65, 0.76),
);
const lowSeat = vec(0.822, 0.35, 0.45);
// Carry the incoming velocity across the lip, then decelerate into the seat.
const landing = new T.CubicBezierCurve3(
	jump.v3,
	jump.v3
		.clone()
		.addScaledVector(
			jump.v3.clone().sub(jump.v2),
			(seated - touchDown) / (touchDown - jumpStart),
		),
	lowSeat,
	lowSeat,
);
function resize(w, h, mobile) {
	width = w;
	height = h;
	vertical = mobile;
	renderer.setSize(w, h, false);
}
function frame(seconds) {
	const t = Math.min(duration, Math.max(0, seconds));
	const lid = ease(0.3, 0.86, t);
	const shake =
		Math.sin((t - 0.2) * 29) * ease(0.2, 0.54, t) * (1 - ease(0.72, 1.15, t));
	hinge.rotation.x = -1.86 * lid - 0.57 * ease(1.45, 2.43, t) + 0.056 * shake;
	boxBody.rotation.z = 0.038 * shake;
	boxBody.position.y = 0.014 * shake;
	const emerge = ease(0.58, 0.96, t);
	const coil = ease(0.92, 1.02, t) * (1 - ease(1.02, 1.14, t));
	const extend = ease(1.02, 1.31, t) * (1 - ease(1.4, 1.68, t));
	const glide = ease(1.17, 1.46, t) * (1 - ease(1.7, 2.08, t));
	const tuck = ease(1.62, 1.96, t) * (1 - ease(2.18, 2.46, t));
	const cushion = ease(2.12, 2.36, t) * (1 - ease(2.39, 2.66, t));
	if (t < jumpStart) {
		const rim = ease(0.79, 1.05, t);
		fox.position.set(
			mix(boxX, jump.v0.x, rim),
			mix(0.292, jump.v0.y, emerge),
			mix(-0.13, jump.v0.z, rim),
		);
	} else if (t < touchDown) {
		const phase = (t - jumpStart) / (touchDown - jumpStart);
		const pushOff = Math.min(1, phase / 0.12);
		jump.getPoint(phase * (1 - (1 - pushOff) ** 2), fox.position);
	} else {
		landing.getPoint(
			Math.min(1, (t - touchDown) / (seated - touchDown)),
			fox.position,
		);
		fox.position.y += 0.03 * ease(seated, 2.62, t);
	}
	const lean = ease(2.95, 3.62, t);
	const lift = ease(3.72, 4.73, t);
	foxRig.scale.y = mix(0.46, 0.84, emerge);
	const moveYaw = mix(-0.12, 1.04, ease(0.7, 1.12, t));
	const turnIn = mix(moveYaw, 2.38, ease(1.44, 1.88, t));
	fox.rotation.y = mix(turnIn, 5.86 - 2 * Math.PI, ease(1.9, 2.86, t));
	foxRig.rotation.z = 0.08 * coil - 0.18 * glide + 0.14 * tuck;
	foxRig.rotation.x = -0.1 * coil + 0.46 * extend + 0.46 * glide + 0.2 * tuck;
	coat.scale.set(
		1 + 0.06 * (coil + cushion),
		1 - 0.21 * coil + 0.1 * extend - 0.18 * cushion,
		1,
	);
	tail.rotation.x = 0.42 * glide - 0.28 * tuck;
	// The haunches stay planted on the lower rim after the landing.
	coat.rotation.y = -0.18 * lean + 0.3 * ease(4.75, 5.75, t);
	coat.rotation.x = 0.055 * lean - 0.045 * lift;
	foxShadow.position.set(fox.position.x, 0.004, fox.position.z);
	foxShadow.material.opacity =
		0.6 *
		(1 - glide * 0.82) *
		ease(jumpStart, 1.31, t) *
		(1 - ease(touchDown, 2.6, t));

	const bump = ease(2.16, 2.34, t) * (1 - ease(2.42, 2.92, t));
	shellPivot.rotation.z =
		-0.082 * bump + 0.037 * ease(2.54, 2.68, t) * (1 - ease(2.7, 3.08, t));
	shellPivot.position.x = shellX + 0.053 * bump;
	leaves.rotation.z = 0.045 * Math.sin((t - 2.18) * 15) * bump;
	const swing = Math.sin((t - 3.72) * 9) * lift * (1 - ease(4.77, 5.5, t));
	lantern.position.set(
		mix(0.2, 0.21, lift),
		mix(0.01, 0.5, lift),
		mix(0.88, 0.73, lift),
	);
	lantern.rotation.z = 0.08 * swing + 0.08 * lift;
	lanternShadow.material.opacity = 0.78 * (1 - lift);
	lanternShadow.position.x = lantern.position.x;
	lanternShadow.position.z = lantern.position.z;
	const light = ease(4.29, 4.75, t) * (1 + 0.028 * Math.sin((t - 4.4) * 8));
	flame.intensity = 4.15 * light;
	glass.emissiveIntensity = 0.81 * light;
	const pick = ease(5.04, 6.04, t);
	const reveal = ease(5.25, 6.12, t);
	selected.position.set(
		0.105 + 0.24 * reveal,
		0.36 + 0.52 * pick,
		0.19 + 0.09 * pick,
	);
	selected.rotation.set(
		-0.26 + 0.25 * reveal,
		-0.14 * reveal,
		-0.1 + 0.26 * reveal,
	);
	const lampReach = ease(3.08, 3.62, t);
	const cardReach = ease(4.5, 4.98, t);
	scene.updateMatrixWorld(true);
	const lampHandle = lantern.localToWorld(vec(0.025, 0.71, 0.01));
	const cardCorner = selected.localToWorld(vec(-0.44, 0.18, 0.032));
	const stride = 0.82 * extend + 0.28 * glide - 0.54 * tuck;
	arm(limbs[0], lampHandle, lampReach, stride - 0.14 * glide);
	arm(limbs[1], cardCorner, cardReach, stride + 0.14 * glide);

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
