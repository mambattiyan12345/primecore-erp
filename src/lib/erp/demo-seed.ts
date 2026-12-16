import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { seedDefaultCoa } from "@/lib/accounting/chart-of-accounts";
import { createAndPostVoucher } from "@/lib/accounting/voucher-engine";
import { createAndPostSalesInvoice, recordCustomerPayment } from "@/lib/erp/o2c-service";
import { createCustomerSubscription } from "@/lib/erp/subscription-service";
import { postStockMovement } from "@/lib/erp/inventory-valuation";
import { createProductionOrder, postProductionJournal } from "@/lib/erp/production-service";
import { executePayrollRun } from "@/lib/erp/payroll-engine";
import { checkoutPosSale, openPosShift } from "@/lib/erp/pos-service";

export async function seedDemoOrganization(prismaClient: PrismaClient) {
  const currencies = [
    { code: "INR", name: "Indian Rupee", symbol: "₹", decimalPlaces: 2 },
    { code: "USD", name: "US Dollar", symbol: "$", decimalPlaces: 2 },
    { code: "GBP", name: "British Pound", symbol: "£", decimalPlaces: 2 },
    { code: "EUR", name: "Euro", symbol: "€", decimalPlaces: 2 },
  ];

  for (const cur of currencies) {
    await prismaClient.currency.upsert({
      where: { code: cur.code },
      create: cur,
      update: {},
    });
  }

  const org = await prismaClient.organization.upsert({
    where: { id: "primecore-demo-org" },
    create: {
      id: "primecore-demo-org",
      name: "Apex Precision Industries Pvt. Ltd.",
      legalName: "Apex Precision Industries Private Limited",
      baseCurrencyCode: "INR",
      activeTaxRegime: "INDIA_GST",
      defaultUxMode: "MODERN",
      gstin: "27AABCA1234F1Z5",
      pan: "AABCA1234F",
    },
    update: {},
  });

  const adminHash = await bcrypt.hash("Admin@1234", 12);
  const ownerHash = await bcrypt.hash("PrimeCore@2026", 12);

  const admin = await prismaClient.user.upsert({
    where: { email: "admin@primecore.local" },
    create: {
      organizationId: org.id,
      email: "admin@primecore.local",
      passwordHash: adminHash,
      fullName: "Apex Admin",
      role: "OWNER",
      preferredUxMode: "MODERN",
    },
    update: {},
  });

  await prismaClient.user.upsert({
    where: { email: "owner@primecore.local" },
    create: {
      organizationId: org.id,
      email: "owner@primecore.local",
      passwordHash: ownerHash,
      fullName: "System Owner",
      role: "OWNER",
      preferredUxMode: "MODERN",
    },
    update: {},
  });

  await prismaClient.user.upsert({
    where: { email: "accountant@primecore.local" },
    create: {
      organizationId: org.id,
      email: "accountant@primecore.local",
      passwordHash: adminHash,
      fullName: "Chief Accountant",
      role: "ACCOUNTANT",
      preferredUxMode: "POWER",
    },
    update: {},
  });

  const fy = await prismaClient.fiscalYear.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "FY2026-27" } },
    create: {
      organizationId: org.id,
      code: "FY2026-27",
      startDate: new Date("2026-04-01T00:00:00.000Z"),
      endDate: new Date("2027-03-31T23:59:59.999Z"),
    },
    update: {},
  });

  const monthNames = [
    "Apr 2026", "May 2026", "Jun 2026", "Jul 2026", "Aug 2026", "Sep 2026",
    "Oct 2026", "Nov 2026", "Dec 2026", "Jan 2027", "Feb 2027", "Mar 2027",
  ];
  for (let i = 0; i < 12; i++) {
    const year = i < 9 ? 2026 : 2027;
    const month = (i + 3) % 12;
    await prismaClient.accountingPeriod.upsert({
      where: { fiscalYearId_periodIndex: { fiscalYearId: fy.id, periodIndex: i + 1 } },
      create: {
        fiscalYearId: fy.id,
        name: monthNames[i],
        periodIndex: i + 1,
        startDate: new Date(Date.UTC(year, month, 1)),
        endDate: new Date(Date.UTC(year, month + 1, 0, 23, 59, 59, 999)),
        status: "OPEN",
      },
      update: {},
    });
  }

  const accounts = await prismaClient.$transaction(
    async (tx) => seedDefaultCoa(tx, org.id, org.baseCurrencyCode),
    { maxWait: 15000, timeout: 60000 }
  );

  for (const regime of ["INDIA_GST", "US_SALES_TAX", "UK_EU_VAT", "GLOBAL_CUSTOM"] as const) {
    await prismaClient.taxRegimeConfig.upsert({
      where: { organizationId_regime: { organizationId: org.id, regime } },
      create: {
        organizationId: org.id,
        regime,
        name: regime.replace(/_/g, " "),
        rulesJson: { regime, enabled: true },
        isDefault: regime === "INDIA_GST",
      },
      update: {},
    });
  }

  // Exchange rates for USD & EUR
  await prismaClient.exchangeRate.upsert({
    where: {
      organizationId_fromCurrency_toCurrency_effectiveDate: {
        organizationId: org.id,
        fromCurrency: "USD",
        toCurrency: "INR",
        effectiveDate: new Date("2026-10-01T00:00:00.000Z"),
      },
    },
    create: {
      organizationId: org.id,
      fromCurrency: "USD",
      toCurrency: "INR",
      rate: "83.00000000",
      effectiveDate: new Date("2026-10-01T00:00:00.000Z"),
    },
    update: {},
  });
  await prismaClient.exchangeRate.upsert({
    where: {
      organizationId_fromCurrency_toCurrency_effectiveDate: {
        organizationId: org.id,
        fromCurrency: "EUR",
        toCurrency: "INR",
        effectiveDate: new Date("2026-11-01T00:00:00.000Z"),
      },
    },
    create: {
      organizationId: org.id,
      fromCurrency: "EUR",
      toCurrency: "INR",
      rate: "90.50000000",
      effectiveDate: new Date("2026-11-01T00:00:00.000Z"),
    },
    update: {},
  });

  // Check if already seeded with transactions so reruns stay strictly idempotent
  const existingVouchers = await prismaClient.voucher.count({
    where: { organizationId: org.id },
  });
  if (existingVouchers > 0) {
    return { orgId: org.id, alreadySeeded: true };
  }

  // 3 Cost Centres + 1 Budget
  const ccCat = await prismaClient.costCentreCategory.create({
    data: { organizationId: org.id, name: "Departments" },
  });
  const ccHq = await prismaClient.costCentre.create({
    data: { organizationId: org.id, categoryId: ccCat.id, code: "CC-HQ", name: "Headquarters & Admin" },
  });
  const ccMfg = await prismaClient.costCentre.create({
    data: { organizationId: org.id, categoryId: ccCat.id, code: "CC-MFG", name: "Manufacturing Plant 1" },
  });
  const ccSales = await prismaClient.costCentre.create({
    data: { organizationId: org.id, categoryId: ccCat.id, code: "CC-SALES", name: "Enterprise Sales" },
  });

  const salExpAcc = accounts.get("6000")!;
  const rentExpAcc = accounts.get("6100")!;
  await prismaClient.budget.create({
    data: {
      organizationId: org.id,
      fiscalYearId: fy.id,
      name: "FY2026-27 Operating Budget",
      lines: {
        create: [
          { accountId: salExpAcc, costCentreId: ccHq.id, periodMonth: 11, budgetedAmount: "500000.0000" },
          { accountId: rentExpAcc, costCentreId: ccHq.id, periodMonth: 11, budgetedAmount: "150000.0000" },
        ],
      },
    },
  });

  // 2 Fixed Assets
  const plantAcc = accounts.get("1500")!;
  const itAcc = accounts.get("1510")!;
  const accumAcc = accounts.get("1590")!;
  const deprExpAcc = accounts.get("6200")!;
  const faCatPlant = await prismaClient.fixedAssetCategory.create({
    data: {
      organizationId: org.id,
      name: "Plant & CNC Machinery",
      method: "WDV",
      ratePercent: "15.0000",
      usefulLifeMonths: 120,
      assetAccountId: plantAcc,
      accumDeprAccountId: accumAcc,
      deprExpenseAccountId: deprExpAcc,
    },
  });
  const faCatIt = await prismaClient.fixedAssetCategory.create({
    data: {
      organizationId: org.id,
      name: "IT & Servers",
      method: "SLM",
      ratePercent: "33.3333",
      usefulLifeMonths: 36,
      assetAccountId: itAcc,
      accumDeprAccountId: accumAcc,
      deprExpenseAccountId: deprExpAcc,
    },
  });
  await prismaClient.fixedAsset.createMany({
    data: [
      {
        organizationId: org.id,
        categoryId: faCatPlant.id,
        assetCode: "FA-CNC-01",
        name: "5-Axis CNC Machining Center",
        acquisitionDate: new Date("2026-04-15T00:00:00.000Z"),
        acquisitionCost: "2400000.0000",
        currentBookValue: "2400000.0000",
        costCentreId: ccMfg.id,
      },
      {
        organizationId: org.id,
        categoryId: faCatIt.id,
        assetCode: "FA-SRV-01",
        name: "Primary ERP Compute Rack",
        acquisitionDate: new Date("2026-05-01T00:00:00.000Z"),
        acquisitionCost: "360000.0000",
        currentBookValue: "360000.0000",
        costCentreId: ccHq.id,
      },
    ],
  });

  // Opening Capital Injection Voucher (Dr Bank 50,00,000 / Cr Share Capital 50,00,000)
  const bankAcc = accounts.get("1010")!;
  const cashAcc = accounts.get("1000")!;
  const capAcc = accounts.get("3000")!;
  await createAndPostVoucher(
    {
      organizationId: org.id,
      voucherType: "RECEIPT",
      postingDate: "2026-10-01",
      currencyCode: "INR",
      exchangeRate: "1",
      narration: "Initial Equity Capital Infusion",
      postImmediately: true,
      lines: [
        { accountId: bankAcc, costCentreId: ccHq.id, debitAmount: "5000000.0000", creditAmount: "0.0000" },
        { accountId: capAcc, costCentreId: ccHq.id, debitAmount: "0.0000", creditAmount: "5000000.0000" },
      ],
    },
    admin.id
  );

  // Customers & Vendors
  const arAcc = accounts.get("1100")!;
  const apAcc = accounts.get("2000")!;
  const salesDomAcc = accounts.get("4000")!;
  const salesExpAcc = accounts.get("4010")!;
  const outTaxAcc = accounts.get("2100")!;
  const defRevAcc = accounts.get("2200")!;
  const invAcc = accounts.get("1300")!;
  const cogsAcc = accounts.get("5000")!;
  const ohAcc = accounts.get("5100")!;
  const statPayAcc = accounts.get("2150")!;
  const netSalPayAcc = accounts.get("2300")!;

  const domCust = await prismaClient.party.create({
    data: {
      organizationId: org.id,
      code: "CUST-001",
      name: "Apex Retail India Pvt. Ltd.",
      partyType: "CUSTOMER",
      currencyCode: "INR",
      taxId: "27AAACA1111B1Z2",
      placeOfSupply: "MH",
      receivableAccountId: arAcc,
      salespersonRef: "SLS-001",
    },
  });
  const usCust = await prismaClient.party.create({
    data: {
      organizationId: org.id,
      code: "CUST-US-01",
      name: "Pacific Robotics Inc. (USA)",
      partyType: "CUSTOMER",
      currencyCode: "USD",
      placeOfSupply: "EXPORT",
      receivableAccountId: arAcc,
    },
  });
  await prismaClient.party.create({
    data: {
      organizationId: org.id,
      code: "VEND-001",
      name: "Bharat Industrial Components",
      partyType: "VENDOR",
      currencyCode: "INR",
      taxId: "29AAACB2222C1Z8",
      placeOfSupply: "KA",
      payableAccountId: apAcc,
    },
  });

  // 1) Domestic GST Invoice + Payment
  await createAndPostSalesInvoice({
    organizationId: org.id,
    customerId: domCust.id,
    invoiceDate: "2026-10-15",
    dueDate: "2026-11-15",
    currencyCode: "INR",
    exchangeRate: "1",
    costCentreId: ccSales.id,
    receivableAccountId: arAcc,
    revenueAccountId: salesDomAcc,
    outputTaxAccountId: outTaxAcc,
    lines: [{ description: "Industrial Control Enclosures (Batch A)", quantity: "20", unitPrice: "7500", taxRatePct: "18" }],
    actorId: admin.id,
  });

  // 2) Foreign USD Invoice ($1,000 @ 83) Settled @ 85 -> Realized Forex Gain ₹2,000
  const settledUsdInv = await createAndPostSalesInvoice({
    organizationId: org.id,
    customerId: usCust.id,
    invoiceDate: "2026-10-20",
    dueDate: "2026-11-20",
    currencyCode: "USD",
    exchangeRate: "83.00000000",
    costCentreId: ccSales.id,
    receivableAccountId: arAcc,
    revenueAccountId: salesExpAcc,
    outputTaxAccountId: outTaxAcc,
    lines: [{ description: "Precision Servo Housings (Export)", quantity: "10", unitPrice: "100", taxRatePct: "0" }],
    actorId: admin.id,
  });
  await recordCustomerPayment({
    organizationId: org.id,
    customerId: usCust.id,
    paymentDate: "2026-11-10",
    currencyCode: "USD",
    exchangeRate: "85.00000000",
    bankAccountId: bankAcc,
    receivableAccountId: arAcc,
    allocations: [{ invoiceId: settledUsdInv.id, allocatedAmount: "1000.00" }],
    actorId: admin.id,
  });

  // 3) Open Foreign USD Invoice ($2,000 @ 84)
  await createAndPostSalesInvoice({
    organizationId: org.id,
    customerId: usCust.id,
    invoiceDate: "2026-12-01",
    dueDate: "2026-12-31",
    currencyCode: "USD",
    exchangeRate: "84.00000000",
    costCentreId: ccSales.id,
    receivableAccountId: arAcc,
    revenueAccountId: salesExpAcc,
    outputTaxAccountId: outTaxAcc,
    lines: [{ description: "CNC Manifold Assemblies", quantity: "20", unitPrice: "100", taxRatePct: "0" }],
    actorId: admin.id,
  });

  // Subscription with Deferred Revenue Schedule
  const plan = await prismaClient.subscriptionPlan.create({
    data: {
      organizationId: org.id,
      code: "PLAN-ENT-YR",
      name: "Apex Predictive Maintenance SaaS (Annual)",
      billingInterval: "ANNUAL",
      price: "120000.0000",
      currencyCode: "INR",
      revenueAccountId: salesDomAcc,
      deferredAccountId: defRevAcc,
    },
  });
  await createCustomerSubscription({
    organizationId: org.id,
    customerId: domCust.id,
    planId: plan.id,
    startDate: "2026-10-01",
    recognitionMonths: 12,
    receivableOrBankAccountId: arAcc,
    actorId: admin.id,
  });

  // Expense Category & POS Terminal + Shift + Sale
  await prismaClient.expenseCategory.create({
    data: {
      organizationId: org.id,
      code: "TRAVEL",
      name: "Business Travel & Lodging",
      accountId: rentExpAcc,
      policyLimit: "25000.0000",
    },
  });
  const posTerm = await prismaClient.posTerminal.create({
    data: {
      organizationId: org.id,
      code: "POS-MAIN-01",
      name: "Factory Outlet Counter",
      location: "Pune Plant",
      cashAccountId: cashAcc,
      bankAccountId: bankAcc,
      salesAccountId: salesDomAcc,
      taxAccountId: outTaxAcc,
    },
  });
  const shift = await openPosShift({
    organizationId: org.id,
    terminalId: posTerm.id,
    cashierId: admin.id,
    openingFloat: "5000.00",
  });
  await checkoutPosSale({
    organizationId: org.id,
    terminalId: posTerm.id,
    shiftId: shift.id,
    lines: [{ description: "Spare Gasket Kit", quantity: "2", unitPrice: "1000", taxRatePct: "18" }],
    payments: [
      { method: "CASH", amount: "1360.00" },
      { method: "UPI", amount: "1000.00" },
    ],
    actorId: admin.id,
  });

  // 2 Godowns with Bins & Batches + Stock
  const uomNos = await prismaClient.unitOfMeasure.create({
    data: { organizationId: org.id, code: "NOS", name: "Numbers / Units" },
  });
  const mainGodown = await prismaClient.godown.create({
    data: {
      organizationId: org.id,
      code: "GDN-MAIN",
      name: "Central Manufacturing Godown",
      isDefault: true,
      bins: { create: [{ binCode: "BIN-A1" }, { binCode: "BIN-B1" }] },
    },
    include: { bins: true },
  });
  await prismaClient.godown.create({
    data: {
      organizationId: org.id,
      code: "GDN-STORE",
      name: "Retail & Dispatch Store",
      bins: { create: [{ binCode: "STORE-01" }] },
    },
  });

  const rmSteel = await prismaClient.item.create({
    data: {
      organizationId: org.id,
      sku: "RM-STEEL-01",
      name: "Cold Rolled Steel Sheet 2mm",
      itemType: "RAW_MATERIAL",
      uomId: uomNos.id,
      hsnSacCode: "7209",
      valuationMethod: "FIFO",
      standardCost: "1200.0000",
      reorderPoint: "20.0000",
      trackBatch: true,
      inventoryAccountId: invAcc,
      cogsAccountId: cogsAcc,
      salesAccountId: salesDomAcc,
    },
  });
  const subFrame = await prismaClient.item.create({
    data: {
      organizationId: org.id,
      sku: "SUB-FRAME-01",
      name: "Welded Chassis Sub-Frame",
      itemType: "SUB_ASSEMBLY",
      uomId: uomNos.id,
      hsnSacCode: "8538",
      valuationMethod: "WEIGHTED_AVG",
      standardCost: "2600.0000",
      inventoryAccountId: invAcc,
      cogsAccountId: cogsAcc,
      salesAccountId: salesDomAcc,
    },
  });
  const fgEncl = await prismaClient.item.create({
    data: {
      organizationId: org.id,
      sku: "FG-ENCL-01",
      name: "Industrial Control Enclosure",
      itemType: "FINISHED_GOOD",
      uomId: uomNos.id,
      hsnSacCode: "8537",
      valuationMethod: "WEIGHTED_AVG",
      standardCost: "4500.0000",
      sellingPrice: "7500.0000",
      trackSerial: true,
      inventoryAccountId: invAcc,
      cogsAccountId: cogsAcc,
      salesAccountId: salesDomAcc,
    },
  });

  await postStockMovement({
    organizationId: org.id,
    itemId: rmSteel.id,
    godownId: mainGodown.id,
    binId: mainGodown.bins[0]?.id,
    batchNumber: "STEEL-B2026-10",
    movementType: "IN",
    postingDate: "2026-10-05",
    quantity: "100",
    unitCost: "1200",
    notes: "Opening Raw Material Batch",
  });

  // 1 Work Center + 2 BOMs + Completed Production Order & Journal
  const wcFab = await prismaClient.workCenter.create({
    data: {
      organizationId: org.id,
      code: "WC-FAB-01",
      name: "CNC Sheet Fabrication & Assembly",
      hourlyLaborRate: "450.0000",
      hourlyOverheadRate: "300.0000",
    },
  });
  const routing = await prismaClient.routing.create({
    data: {
      organizationId: org.id,
      code: "RT-ENCL-01",
      name: "Enclosure Standard Routing",
      operations: {
        create: {
          sequence: 10,
          workCenterId: wcFab.id,
          operationName: "Laser Cut, Bend & Powder Coat",
          setupMinutes: "30.00",
          runMinutesPerUnit: "45.00",
        },
      },
    },
  });
  const subBom = await prismaClient.billOfMaterial.create({
    data: {
      organizationId: org.id,
      bomCode: "BOM-FRAME-01",
      name: "Chassis Sub-Frame BOM",
      outputItemId: subFrame.id,
      outputQty: "1.0000",
      components: {
        create: { lineOrder: 1, itemId: rmSteel.id, qtyPerBatch: "2.0000", scrapPercent: "5.00" },
      },
    },
  });
  const fgBom = await prismaClient.billOfMaterial.create({
    data: {
      organizationId: org.id,
      bomCode: "BOM-ENCL-01",
      name: "Control Enclosure BOM v1",
      outputItemId: fgEncl.id,
      outputQty: "1.0000",
      routingId: routing.id,
      components: {
        create: {
          lineOrder: 1,
          itemId: rmSteel.id,
          qtyPerBatch: "2.0000",
          scrapPercent: "5.00",
        },
      },
    },
  });

  // Keep subBom referenced cleanly
  void subBom;

  const prodOrder = await createProductionOrder({
    organizationId: org.id,
    bomId: fgBom.id,
    godownId: mainGodown.id,
    targetQty: "5",
    plannedDate: "2026-11-05",
    actorId: admin.id,
  });
  await postProductionJournal({
    organizationId: org.id,
    productionOrderId: prodOrder.id,
    producedQty: "5",
    postingDate: "2026-11-06",
    inventoryAccountId: invAcc,
    overheadAbsorptionAccountId: ohAcc,
    actorId: admin.id,
  });

  // 6 People (4 Employees, 1 Contractor, 1 Salesperson) + 2 Payroll Runs
  await prismaClient.person.createMany({
    data: [
      {
        organizationId: org.id,
        employeeCode: "EMP-001",
        fullName: "Priya Nair",
        workerType: "EMPLOYEE",
        costCentreId: ccHq.id,
        dateOfJoining: new Date("2025-01-15T00:00:00.000Z"),
        monthlyCtcOrFee: "80000.0000",
        basicPercent: "50.00",
        epfApplicable: true,
        epfWageCeiling: "25000.0000",
      },
      {
        organizationId: org.id,
        employeeCode: "EMP-002",
        fullName: "Rohan Deshmukh",
        workerType: "EMPLOYEE",
        costCentreId: ccMfg.id,
        dateOfJoining: new Date("2025-03-01T00:00:00.000Z"),
        monthlyCtcOrFee: "45000.0000",
        basicPercent: "50.00",
        epfApplicable: true,
        epfWageCeiling: "25000.0000",
      },
      {
        organizationId: org.id,
        employeeCode: "EMP-003",
        fullName: "Kavita Iyer",
        workerType: "EMPLOYEE",
        costCentreId: ccHq.id,
        dateOfJoining: new Date("2025-06-01T00:00:00.000Z"),
        monthlyCtcOrFee: "36000.0000",
        basicPercent: "50.00",
        epfApplicable: true,
        epfWageCeiling: "25000.0000",
      },
      {
        organizationId: org.id,
        employeeCode: "EMP-004",
        fullName: "Vikram Singh",
        workerType: "EMPLOYEE",
        costCentreId: ccMfg.id,
        dateOfJoining: new Date("2026-01-10T00:00:00.000Z"),
        monthlyCtcOrFee: "20000.0000",
        basicPercent: "50.00",
        epfApplicable: true,
        esiApplicable: true,
        epfWageCeiling: "25000.0000",
      },
      {
        organizationId: org.id,
        employeeCode: "CON-001",
        fullName: "Arjun Consulting Services",
        workerType: "CONTRACTOR",
        costCentreId: ccHq.id,
        dateOfJoining: new Date("2026-04-01T00:00:00.000Z"),
        monthlyCtcOrFee: "60000.0000",
        epfApplicable: false,
        ptApplicable: false,
        contractorTdsRatePct: "10.00",
      },
      {
        organizationId: org.id,
        employeeCode: "SLS-001",
        fullName: "Meera Krishnan",
        workerType: "SALESPERSON",
        costCentreId: ccSales.id,
        dateOfJoining: new Date("2025-08-01T00:00:00.000Z"),
        monthlyCtcOrFee: "40000.0000",
        basicPercent: "50.00",
        epfApplicable: true,
        epfWageCeiling: "25000.0000",
        commissionRatePercent: "2.00",
      },
    ],
  });

  await executePayrollRun({
    organizationId: org.id,
    periodMonth: "2026-10",
    payDate: "2026-10-31",
    salaryExpenseAccountId: salExpAcc,
    statutoryPayableAccountId: statPayAcc,
    salaryPayableOrBankAccountId: netSalPayAcc,
    actorId: admin.id,
  });
  await executePayrollRun({
    organizationId: org.id,
    periodMonth: "2026-11",
    payDate: "2026-11-30",
    salaryExpenseAccountId: salExpAcc,
    statutoryPayableAccountId: statPayAcc,
    salaryPayableOrBankAccountId: netSalPayAcc,
    actorId: admin.id,
  });

  // Bank Account + Sample Statement Lines
  const bankRecord = await prismaClient.bankAccount.create({
    data: {
      organizationId: org.id,
      ledgerAccountId: bankAcc,
      bankName: "HDFC Corporate Bank",
      accountNumberMasked: "XXXX-4821",
      ifscOrRouting: "HDFC0000240",
    },
  });
  const stmtImp = await prismaClient.bankStatementImport.create({
    data: {
      organizationId: org.id,
      bankAccountId: bankRecord.id,
      fileName: "hdfc_nov_2026.csv",
      totalLines: 2,
    },
  });
  await prismaClient.bankStatementLine.createMany({
    data: [
      {
        importId: stmtImp.id,
        txnDate: new Date("2026-11-10T00:00:00.000Z"),
        description: "SWIFT Export Settlement - Pacific Robotics",
        reference: "SWIFT-85000",
        debitAmount: "0.0000",
        creditAmount: "85000.0000",
        matchStatus: "MATCHED",
      },
      {
        importId: stmtImp.id,
        txnDate: new Date("2026-11-30T00:00:00.000Z"),
        description: "NEFT Bank Maintenance Charge",
        reference: "CHG-202611",
        debitAmount: "590.0000",
        creditAmount: "0.0000",
        matchStatus: "UNMATCHED",
      },
    ],
  });

  return { orgId: org.id, alreadySeeded: false };
}
