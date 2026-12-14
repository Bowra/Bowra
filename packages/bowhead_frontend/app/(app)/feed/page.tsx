"use client";

import { Suspense } from "react";

import { FeedPage } from "@/components/feed/FeedPage";

/** 动态 (FEATURE_HOME_FEED): the page reads `?filter=` and `?item=`, so it renders inside a Suspense boundary. */
export default function FeedRoute() {
  return (
    <Suspense fallback={null}>
      <FeedPage />
    </Suspense>
  );
}
