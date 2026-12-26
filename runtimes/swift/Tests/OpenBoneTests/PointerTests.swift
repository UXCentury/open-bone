// Touches and the mouse on OpenBoneView: hovers end when the finger lifts or the mouse leaves, and a cancelled touch is
// not a click.
// SPDX-License-Identifier: MIT
#if canImport(MetalKit)
import OpenBone
import XCTest
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

@MainActor
final class PointerTests: XCTestCase {
    /// A 400 x 400 view of a document running its first state machine.
    private func show(_ path: String) throws -> (OpenBoneView, OpenBoneInstance) {
        let inst = try OpenBoneInstance(document: OpenBoneDocument(contentsOf: repoRoot.appendingPathComponent(path)))
        try inst.useStateMachine()
        let view = OpenBoneView(frame: CGRect(x: 0, y: 0, width: 400, height: 400), device: MTLCreateSystemDefaultDevice())
        view.isPaused = true
        view.isAudioEnabled = false
        view.instance = inst
        inst.advance(0)
        return (view, inst)
    }

    private func step(_ inst: OpenBoneInstance) {
        for _ in 0 ..< 3 { inst.advance(1.0 / 60) }
    }

    /// The view's viewport is only set when it draws, so points here are found through it either way.
    private func point(_ view: OpenBoneView, _ x: Double, _ y: Double) -> CGPoint {
        let p = view.viewport.toView(OpenBonePoint(x: x, y: y))
        return CGPoint(x: p.x, y: p.y)
    }

    #if canImport(UIKit)
    private final class Touch: UITouch {
        var point = CGPoint.zero
        override func location(in view: UIView?) -> CGPoint { point }
    }

    private func touch(_ p: CGPoint) -> Set<UITouch> {
        let t = Touch()
        t.point = p
        return [t]
    }

    func testHoverEndsWhenTheFingerLifts() throws {
        let (view, inst) = try show("examples/button.obone")
        let finger = touch(point(view, 0, 0))
        view.touchesBegan(finger, with: nil)
        step(inst)
        XCTAssertEqual(inst.input("hover"), .bool(true))
        view.touchesEnded(finger, with: nil)
        step(inst)
        XCTAssertEqual(inst.input("hover"), .bool(false))
    }

    func testCancelledTouchIsNotAClick() throws {
        let (view, inst) = try show("examples/walker.obone")
        // Clicking the button at (0, -30) toggles "walk".
        let finger = touch(point(view, 0, -30))
        view.touchesBegan(finger, with: nil)
        step(inst)
        view.touchesCancelled(finger, with: nil)
        step(inst)
        XCTAssertEqual(inst.input("walk"), .bool(false))
        view.touchesBegan(finger, with: nil)
        step(inst)
        view.touchesEnded(finger, with: nil)
        step(inst)
        XCTAssertEqual(inst.input("walk"), .bool(true))
    }
    #else
    func testHoverEndsWhenTheMouseLeaves() throws {
        let (view, inst) = try show("examples/button.obone")
        let p = point(view, 0, 0)
        let at = view.isFlipped ? p : CGPoint(x: p.x, y: view.bounds.height - p.y)
        func mouse(_ type: NSEvent.EventType) throws -> NSEvent {
            try XCTUnwrap(NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: 0, windowNumber: 0,
                                             context: nil, eventNumber: 0, clickCount: 1, pressure: 0))
        }
        try view.mouseMoved(with: mouse(.mouseMoved))
        try view.mouseDown(with: mouse(.leftMouseDown))
        try view.mouseUp(with: mouse(.leftMouseUp))
        step(inst)
        XCTAssertEqual(inst.input("hover"), .bool(true), "the mouse is still over the button after a click")
        try view.mouseExited(with: mouse(.mouseMoved))
        step(inst)
        XCTAssertEqual(inst.input("hover"), .bool(false))
    }
    #endif
}
#endif
