import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const perPage = Math.max(1, Math.min(100, parseInt(searchParams.get("perPage") || "10", 10)));
    const month = searchParams.get("month"); // YYYY-MM
    const search = searchParams.get("search")?.trim();
    const showCancelled = searchParams.get("showCancelled") === "1";

    const where: Prisma.AllegroOrderWhereInput = {};
    if (!showCancelled) where.status = { not: "CANCELLED" };
    if (month) {
      const [year, mon] = month.split("-").map(Number);
      if (year && mon) where.boughtAt = { gte: new Date(year, mon - 1, 1), lt: new Date(year, mon, 1) };
    }
    if (search) {
      where.OR = [
        { checkoutFormId: { contains: search, mode: "insensitive" } },
        { buyerLogin: { contains: search, mode: "insensitive" } },
        { buyerName: { contains: search, mode: "insensitive" } },
      ];
    }

    const [orders, total] = await Promise.all([
      prisma.allegroOrder.findMany({
        where,
        omit: { rawJson: true },
        include: { items: { include: { label: true } } },
        orderBy: { boughtAt: "desc" },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      prisma.allegroOrder.count({ where }),
    ]);

    return NextResponse.json({ orders, total, page, perPage });
  } catch (error) {
    console.error("Allegro orders fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch Allegro orders" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { orderIds } = await request.json();
    if (!orderIds || !Array.isArray(orderIds)) {
      return NextResponse.json({ error: "Order IDs required" }, { status: 400 });
    }
    await prisma.allegroOrder.deleteMany({ where: { id: { in: orderIds } } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Allegro orders delete error:", error);
    return NextResponse.json({ error: "Failed to delete Allegro orders" }, { status: 500 });
  }
}
