import React from "react";
import { Heading, Paragraph } from "@dynatrace/strato-components/typography";

export const Placeholder = ({ title, step }: { title: string; step: string }) => (
  <section className="page">
    <Heading level={1}>{title}</Heading>
    <Paragraph className="placeholder">이 페이지는 {step}에서 Dynatrace Managed API로 다시 구현합니다. 진행 상황은 docs/design.md를 보세요.</Paragraph>
  </section>
);
