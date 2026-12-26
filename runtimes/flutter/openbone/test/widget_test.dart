// OpenBoneWidget rendering on the host (flutter_tester): loads examples/knight.obone with its PNGs, draws a frame and
// checks pixels; compares to a golden on Linux (`flutter test --update-goldens` regenerates it).
// SPDX-License-Identifier: MIT
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

// material_ui needs Flutter 3.50+; the plugin supports 3.41+.
// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:openbone/openbone.dart';

import 'conformance_test.dart' show repoRoot;

Future<ui.Image> _capture(WidgetTester tester, GlobalKey key) async {
  final boundary = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  return (await tester.runAsync(() => boundary.toImage()))!;
}

Future<int> _opaquePixels(WidgetTester tester, ui.Image image) async {
  final data = (await tester.runAsync(() => image.toByteData(format: ui.ImageByteFormat.rawStraightRgba)))!;
  final px = data.buffer.asUint8List();
  var n = 0;
  for (var i = 3; i < px.length; i += 4) {
    if (px[i] > 200) n++;
  }
  return n;
}

Future<void> _pumpUntilLoaded(WidgetTester tester, OpenBoneController c) async {
  for (var i = 0; i < 100 && !c.isLoaded; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
    await tester.pump();
  }
  expect(c.isLoaded, isTrue, reason: 'document did not load');
  await tester.pump();
  await tester.pump();
}

void main() {
  testWidgets('particle dot is white with straight alpha', (tester) async {
    final dot = (await tester.runAsync(OpenBoneTextures.particleDot))!;
    final data = (await tester.runAsync(() => dot.toByteData(format: ui.ImageByteFormat.rawStraightRgba)))!;
    final px = data.buffer.asUint8List();
    final centre = (32 * 64 + 32) * 4;
    expect(px.sublist(centre, centre + 4), [255, 255, 255, greaterThan(200)]);
    final mid = (32 * 64 + 50) * 4; // partly transparent, still white
    expect(px[mid + 3], inExclusiveRange(0, 255));
    expect(px[mid], greaterThan(250));
  });

  testWidgets('draws the knight and reacts to the controller', (tester) async {
    final controller = OpenBoneController();
    final key = GlobalKey();
    await tester.pumpWidget(Directionality(
      textDirection: TextDirection.ltr,
      child: Center(
        child: RepaintBoundary(
          key: key,
          child: SizedBox(
            width: 320,
            height: 320,
            child: OpenBoneWidget.file('$repoRoot/examples/knight.obone', controller: controller, animation: 'idle'),
          ),
        ),
      ),
    ));
    await _pumpUntilLoaded(tester, controller);
    controller.pause(); // deterministic frame
    controller.play('idle');
    await tester.pump();
    final image = await _capture(tester, key);
    expect(image.width, 320);
    final opaque = await _opaquePixels(tester, image);
    expect(opaque, greaterThan(320 * 320 ~/ 20), reason: 'knight should cover a good part of the view');
    if (Platform.isLinux) {
      await expectLater(find.byKey(key), matchesGoldenFile('goldens/knight_idle.png'));
    }
    expect(controller.instance!.document.animations.map((a) => a.name), contains('walk'));
    await tester.pumpWidget(const SizedBox());
    expect(controller.isLoaded, isFalse);
    controller.dispose();
  });

  testWidgets('pointer input reaches the state machine', (tester) async {
    final controller = OpenBoneController();
    final states = <OpenBoneStateChange>[];
    controller.stateChanges.listen(states.add);
    await tester.pumpWidget(Directionality(
      textDirection: TextDirection.ltr,
      child: Center(
        child: SizedBox(
          width: 400,
          height: 400,
          child: OpenBoneWidget.file('$repoRoot/examples/button.obone', controller: controller),
        ),
      ),
    ));
    await _pumpUntilLoaded(tester, controller);
    final inst = controller.instance!;
    expect(inst.stateMachine, isNotNull);
    // Press the button's centre: find it from the draw list bounds.
    final (minX, minY, maxX, maxY) = inst.bounds;
    final view = OpenBoneViewTransform(inst.document, const Size(400, 400));
    final centre = view.toLocal((minX + maxX) / 2, (minY + maxY) / 2);
    final gesture = await tester.startGesture(tester.getTopLeft(find.byType(OpenBoneWidget)) + centre);
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    await gesture.up();
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(states, isNotEmpty, reason: 'pressing the button should change state');
    await tester.pumpWidget(const SizedBox());
    controller.dispose();
  });

  group('hover', () {
    Future<OpenBoneController> show(WidgetTester tester, String path) async {
      final controller = OpenBoneController();
      await tester.pumpWidget(Directionality(
        textDirection: TextDirection.ltr,
        child: Center(
          child: SizedBox(width: 400, height: 400, child: OpenBoneWidget.file('$repoRoot/$path', controller: controller)),
        ),
      ));
      await _pumpUntilLoaded(tester, controller);
      return controller;
    }

    Offset at(WidgetTester tester, OpenBoneController c, double x, double y) =>
        tester.getTopLeft(find.byType(OpenBoneWidget)) +
        OpenBoneViewTransform(c.instance!.document, const Size(400, 400)).toLocal(x, y);

    Offset centre(WidgetTester tester, OpenBoneController c) {
      final (minX, minY, maxX, maxY) = c.instance!.bounds;
      return at(tester, c, (minX + maxX) / 2, (minY + maxY) / 2);
    }

    Future<void> frames(WidgetTester tester) async {
      for (var i = 0; i < 4; i++) {
        await tester.pump(const Duration(milliseconds: 16));
      }
    }

    Future<void> close(WidgetTester tester, OpenBoneController c) async {
      await tester.pumpWidget(const SizedBox());
      c.dispose();
    }

    testWidgets('ends when a finger lifts', (tester) async {
      final c = await show(tester, 'examples/button.obone');
      final finger = await tester.startGesture(centre(tester, c));
      await frames(tester);
      expect(c.instance!.getInput('hover'), true);
      await finger.up();
      await frames(tester);
      expect(c.instance!.getInput('hover'), false);
      await close(tester, c);
    });

    testWidgets('stays after a mouse click and ends when the mouse leaves', (tester) async {
      final c = await show(tester, 'examples/button.obone');
      final mouse = await tester.createGesture(kind: ui.PointerDeviceKind.mouse);
      await mouse.addPointer(location: Offset.zero);
      await mouse.moveTo(centre(tester, c));
      await mouse.down(centre(tester, c));
      await frames(tester);
      await mouse.up();
      await frames(tester);
      expect(c.instance!.getInput('hover'), true);
      await mouse.moveTo(Offset.zero);
      await frames(tester);
      expect(c.instance!.getInput('hover'), false);
      await mouse.removePointer();
      await close(tester, c);
    });

    testWidgets('a cancelled touch is not a click', (tester) async {
      final c = await show(tester, 'examples/walker.obone');
      // Clicking the button at (0, -30) toggles "walk".
      final cancelled = await tester.startGesture(at(tester, c, 0, -30));
      await frames(tester);
      await cancelled.cancel();
      await frames(tester);
      expect(c.instance!.getInput('walk'), false);
      final finger = await tester.startGesture(at(tester, c, 0, -30));
      await frames(tester);
      await finger.up();
      await frames(tester);
      expect(c.instance!.getInput('walk'), true);
      await close(tester, c);
    });
  });

  testWidgets('text draws with the document\'s embedded font', (tester) async {
    // Any TrueType file will do: it is registered under a family nothing has installed.
    final ttf = File('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');
    if (!ttf.existsSync()) {
      markTestSkipped('no DejaVuSans.ttf on this machine');
      return;
    }
    final src = 'data:font/ttf;base64,${base64Encode(ttf.readAsBytesSync())}';
    final json = '{"format":"openbone","version":1,"name":"fonts","width":10,"height":10,'
        '"fonts":[{"id":"f","name":"Check","family":"OpenBone Embedded Check","src":"$src"}],'
        '"skeleton":{"bones":[{"id":"b","name":"root","parent":null}],"slots":[],"skins":[]}}';
    final doc = OpenBoneDocument.bytes(Uint8List.fromList(utf8.encode(json)));
    expect(doc.fonts.single.family, 'OpenBone Embedded Check');
    final fonts = (await tester.runAsync(() => OpenBoneFonts.load(doc)))!;
    final families = fonts.families('Not Installed, openbone embedded check, sans-serif', 400);
    expect(families, hasLength(3));
    expect(families[0], 'Not Installed');
    expect(families[1], startsWith('openbone-font-'));
    expect(families[2], 'sans-serif');
    expect(fonts.families('Georgia, serif', 400), ['Georgia', 'serif']);
    // The test font draws every glyph as a size × size square; DejaVu Sans's "il" is far narrower.
    double width(List<String> list) {
      final p = TextPainter(
        text: TextSpan(
          text: 'il',
          style: TextStyle(fontFamily: list.first, fontFamilyFallback: list.sublist(1), fontSize: 20),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      final w = p.width;
      p.dispose();
      return w;
    }

    expect(width(['OpenBone Embedded Check']), 40);
    // The registered name draws with the embedded file. (flutter_tester resolves every unknown family to its test
    // font, so the engine skipping an uninstalled first family, as on devices, can't be shown here.)
    expect(width(fonts.families('openbone embedded check, sans-serif', 400)), lessThan(20));
    doc.dispose();
  });

  testWidgets('pixel art (textureFilter nearest) draws with hard texel edges', (tester) async {
    // A 2×2 image (red, blue / green, white) drawn 8×8.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8AAQmDqPwgAAEnICfchVbMlAAAAAElFTkSuQmCC';
    Future<List<int>> pixel(String filter, int x, int y) async {
      final json = '{"format":"openbone","version":1,"name":"px","width":8,"height":8,"originX":4,"originY":4,"fps":30$filter,'
          '"images":[{"id":"img","name":"px","src":"data:image/png;base64,$png","width":2,"height":2}],'
          '"skeleton":{"bones":[{"id":"b","name":"root","parent":null}],"slots":[{"id":"s","name":"px","bone":"b","attachment":"r"}],'
          '"skins":[{"id":"skin_default","name":"default","attachments":{"s":{"r":{"type":"region","name":"r","image":"img","width":8,"height":8}}}}]},'
          '"animations":[]}';
      final doc = OpenBoneDocument.bytes(Uint8List.fromList(utf8.encode(json)));
      final textures = (await tester.runAsync(() => OpenBoneTextures.load(doc)))!;
      final inst = doc.createInstance()..advance(0);
      final recorder = ui.PictureRecorder();
      final canvas = Canvas(recorder)
        ..translate(4, 4)
        ..scale(1, -1);
      OpenBoneRenderer().draw(canvas, inst.drawList(), textures);
      final image = (await tester.runAsync(() => recorder.endRecording().toImage(8, 8)))!;
      final data = (await tester.runAsync(() => image.toByteData(format: ui.ImageByteFormat.rawStraightRgba)))!;
      final i = (y * 8 + x) * 4;
      final px = data.buffer.asUint8List().sublist(i, i + 4);
      expect(textures.sampling('img')?.isNearest, filter.isNotEmpty);
      inst.dispose();
      textures.dispose();
      doc.dispose();
      return px;
    }

    // Pixel (3, 1) sits 3/8 of a texel from the red/blue edge: unfiltered it is pure red, smoothed it blends in blue.
    expect(await pixel(',"textureFilter":"nearest"', 3, 1), [255, 0, 0, 255]);
    expect((await pixel('', 3, 1))[2], greaterThan(0));
  });

  testWidgets('two-colour tint and outlines draw the exact colours', (tester) async {
    // A grey 8×8 image, tinted (light, dark) and outlined; read at its middle and just outside its right edge.
    final recorder = ui.PictureRecorder();
    Canvas(recorder).drawRect(const Rect.fromLTWH(0, 0, 8, 8), Paint()..color = const Color(0xFF808080));
    final grey = (await tester.runAsync(() => recorder.endRecording().toImage(8, 8)))!;
    final png = (await tester.runAsync(() => grey.toByteData(format: ui.ImageByteFormat.png)))!;
    final src = base64.encode(png.buffer.asUint8List());
    final json = '{"format":"openbone","version":2,"requires":["outlines"],"name":"t","width":32,"height":32,"originX":16,"originY":16,"fps":30,'
        '"images":[{"id":"img","name":"px","src":"data:image/png;base64,$src","width":8,"height":8}],'
        '"skeleton":{"bones":[{"id":"b","name":"root","parent":null}],"slots":[{"id":"o","name":"line","bone":"b","attachment":"line"},'
        '{"id":"s","name":"px","bone":"b","attachment":"r","color":"#ff8000ff","dark":"#0000ffff"},'
        '{"id":"s2","name":"px2","bone":"b","attachment":"r","color":"#ff8000ff","dark":"#0000ffff"}],'
        '"skins":[{"id":"skin_default","name":"default","attachments":{'
        '"o":{"line":{"type":"outline","name":"line","color":"#20c040","width":4,"end":"s"}},'
        '"s":{"r":{"type":"region","name":"r","image":"img","width":8,"height":8}},'
        '"s2":{"r":{"type":"region","name":"r","image":"img","width":8,"height":8,"x":-12}}}}]},"animations":[]}';
    final doc = OpenBoneDocument.bytes(Uint8List.fromList(utf8.encode(json)));
    final textures = (await tester.runAsync(() => OpenBoneTextures.load(doc)))!;
    final inst = doc.createInstance()..advance(0);
    final list = inst.drawList();
    expect(list.items.first.kind, OpenBoneItemKind.outline);
    final out = ui.PictureRecorder();
    final canvas = Canvas(out)
      ..drawColor(const Color(0xFF000000), BlendMode.src)
      ..translate(16, 16)
      ..scale(1, -1);
    OpenBoneRenderer().draw(canvas, list, textures);
    final image = (await tester.runAsync(() => out.endRecording().toImage(32, 32)))!;
    final data = (await tester.runAsync(() => image.toByteData(format: ui.ImageByteFormat.rawStraightRgba)))!;
    void near(int x, int y, List<int> want) {
      final px = data.buffer.asUint8List().sublist((y * 32 + x) * 4, (y * 32 + x) * 4 + 3);
      for (var i = 0; i < 3; i++) {
        expect(px[i], closeTo(want[i], 3), reason: 'pixel $x,$y is $px, wanted $want');
      }
    }

    // dark + (light - dark) * 0.5 on both tinted pictures; the outline's own colour beside the first one.
    near(16, 16, [128, 64, 127]);
    near(4, 16, [128, 64, 127]);
    near(22, 16, [0x20, 0xc0, 0x40]);
    inst.dispose();
    textures.dispose();
    doc.dispose();
  });
}
