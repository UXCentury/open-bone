package com.openbone.runtime.data;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Runtime version check (core/requirements.ts). A document that uses a feature older runtimes would draw wrongly is
 * written as {@code version: 2} with {@code requires} naming those features; a runtime refuses a file that needs a
 * feature it doesn't know instead of drawing part of it.
 */
public final class Requirements {
  private Requirements() {}

  /** The highest document format version this runtime reads. */
  public static final int MAX_VERSION = 2;

  /** Every feature this runtime can play, in the order they were added (the same list in every runtime). */
  public static final List<String> KNOWN_FEATURES = Collections.unmodifiableList(Arrays.asList(
      "inverseClipping", "vertexColors", "skinKeys", "attachmentFades", "drawOrderFolders", "boundingCircles", "nestedSkeletons", "skinSets", "outlines",
      "delayedTimelines", "stretchInherit", "influenceDeforms"));

  /** Throw a clear error if the document ({@code version}, {@code requires}) needs features this runtime doesn't know. */
  public static void check(Object version, Object requires) {
    check(version, requires, "This OpenBone runtime");
  }

  public static void check(Object version, Object requires, String runtime) {
    if (version instanceof Number && ((Number) version).doubleValue() > MAX_VERSION)
      throw new IllegalArgumentException(runtime + " is too old for this file (format version " + com.openbone.runtime.JsNum.toString(((Number) version).doubleValue())
          + "; it reads up to " + MAX_VERSION + "). Update the OpenBone runtime.");
    List<String> missing = new ArrayList<>();
    if (requires instanceof List)
      for (Object f : (List<?>) requires) if (f instanceof String && !KNOWN_FEATURES.contains(f)) missing.add((String) f);
    if (!missing.isEmpty())
      throw new IllegalArgumentException(runtime + " is too old for this file: it uses " + String.join(", ", missing) + ". Update the OpenBone runtime.");
  }
}
