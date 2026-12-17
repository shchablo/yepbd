// A static structural generate example. Open this file in YepBD.
module generate_lane #(parameter ID = 0, W = 4) (
    input  logic [W-1:0] data_in,
    output logic [W-1:0] data_out
);
    assign data_out = data_in;
endmodule

module generate_sink(input logic [3:0] data);
endmodule

module top #(parameter LANES = 3, W = 4) (
    input  logic [LANES*W-1:0] data_in,
    output logic [LANES*W-1:0] data_out
);
    genvar i;
    generate
        for (i = 0; i < LANES; i++) begin : g_lane
            wire [W-1:0] lane_data;
            generate_lane #(.ID(i), .W(W)) u_lane (
                .data_in(data_in[i*W +: W]),
                .data_out(lane_data)
            );
            generate_lane #(.ID(i), .W(W)) u_output (
                .data_in(lane_data),
                .data_out(data_out[i*W +: W])
            );
            if (i == 0) begin : g_monitor
                generate_sink u_monitor(.data(lane_data));
            end
        end
    endgenerate
endmodule
